/**
 * PAM READS ONE MEETING (D129). Server only.
 *
 * She reads what Fireflies already wrote about the meeting (its overview and its action items), never
 * the full transcript: less to send to the model, less private detail in play, and the summary is what
 * a person would skim anyway. What comes back is checked field by field before anything uses it: a
 * company she was not given, an address that was not in the meeting, an owner who is not on the team or
 * a date that is not a date is dropped, not trusted.
 */
import { call, pamModel } from '../pam';
import { CRM_TEAM, teamMember } from '../schema';
import { NO_EM_DASH_INSTRUCTION, stripEmDashes } from '../../em-dash';
import { scrub } from './match';

export type MeetingCompany = {
  id: string;
  name: string;
  status?: string | null;
  owner?: string | null;
  /** The attendees from this company, with what the CRM already knows about each. */
  people: { email: string; displayName?: string; known?: string }[];
  openDeals: { id: string; name: string; stage: string }[];
  openActions: { task: string; owner: string; due: string | null }[];
};

export type MeetingInput = {
  firefliesId: string;
  title: string;
  date: string;
  url: string;
  /** Polynize people in the meeting, by name where they are on the CRM team. */
  polynize: string[];
  companies: MeetingCompany[];
  overview?: string;
  actionItems?: string;
  /** People the team has marked "want to meet", so a route to one is noticed. */
  wantToMeet: { name: string; title?: string; company: string }[];
  /** Every CRM company's name, so a mention of one is noticed as a connection. */
  crmCompanies?: string[];
};

export type NextStep = { companyId: string; task: string; owner: string | null; due: string | null; whose: 'polynize' | 'customer' };
export type NewPerson = { companyId: string; email: string; firstName: string; lastName?: string; title?: string };
export type StageIdea = { dealId: string; to: string; why: string };

export type Interpretation = {
  activity: string;
  summary: string[];
  nextSteps: NextStep[];
  people: NewPerson[];
  opportunity: string | null;
  stageIdeas: StageIdea[];
  compliance: string[];
  connections: string[];
  unsure: string[];
  /** The model could not be read: the meeting is reported, nothing is written, and it is tried again next run. */
  failed?: boolean;
};

const STAGES = ['contacted', 'discovery', 'demo', 'proposal', 'negotiation', 'won', 'lost'];

/**
 * The privacy and accuracy rules, in the words of the brief where it has them. They sit in the prompt
 * AND are enforced after: scrub() blanks card, bank and password patterns whatever the model returns.
 */
export const PRIVACY_RULES = `PRIVACY, WITHOUT EXCEPTION
- Leave out personal, HR, health and money details about people: illness, family, personal finances, pay, performance, leave, someone being hired, fired or unhappy in their job. Business facts about the deal (budgets, prices, scope, timing) are fine.
- Never copy bank details, card numbers, account numbers or passwords, even partly.
- If something is ambiguous or you are not sure, say so in "unsure". Do not guess. Never invent a name, a title, a date or an email address.`;

function system(): string {
  const team = CRM_TEAM.map((m) => m.name).join(', ');
  return `You are Pam, the assistant inside Polynize's CRM, preparing the leadership team's morning business-development update. Polynize sells an AI workforce-capability platform to large organisations, often through partners. The team: ${team}.

You are given one meeting: who was in it, the CRM companies their email addresses belong to, what the CRM already holds about those companies, and Fireflies' own summary of the meeting. Return one JSON object, nothing else:

{
  "activity": "One line in this style: 'Shourov met Amit (Planckpoint, Head of Bids): co-branded bid diagnostic, they want a scoped pilot by March.' Name every Polynize person who was there and the client people whose names the summary gives (first names), the company, then what happened. Under 40 words.",
  "summary": ["3 to 5 short lines on what was discussed and agreed, for the company's history in the CRM."],
  "next_steps": [{"company_id": "one of the ids given", "task": "verb first, specific", "owner": "a team first name, or null if it is the client's move", "due": "YYYY-MM-DD or null", "whose": "polynize or customer"}],
  "people": [{"company_id": "...", "email": "an attendee address from that company, exactly as given", "first_name": "...", "last_name": "...", "title": "only if stated"}],
  "opportunity": "One sentence on a business opportunity this meeting opens (an introduction, a wider rollout, a partner angle), or null.",
  "stage_ideas": [{"deal_id": "an open deal id given", "to": "contacted, discovery, demo, proposal, negotiation, won or lost", "why": "one line"}],
  "compliance": ["Only something Conrad (compliance) must act on: a commitment Polynize made or was asked to make about data handling, privacy, security, contracts or legal terms; client material shared with us; or a claim made about the product that could be held against us. Not general context about the client's industry. Usually empty."],
  "connections": ["A person on the want-to-meet list, or a company from the CRM list, mentioned in this meeting, and why it matters. Name them exactly as listed. Empty if none."],
  "unsure": ["Anything you could not tell, for example which company an action belongs to, or a name you could not confirm."]
}

WHO IS WHO (read this before writing anything)
- Fireflies often mishears "Polynize": "Pollen Eyes", "Polynise", "Poly Nice", "Polly Nice", "Polynizer" and the like all mean Polynize.
- Polynize's own product is a diagnostics and AI workforce-capability platform. When the summary describes a diagnostics platform, assessments or reinforcement learning for people, it is almost always Polynize presenting its own product, not the other company's. Say so the right way round: the other company reviewed or heard about Polynize's platform.
- Keep the two sides straight. The POLYNIZE PEOPLE are ours; everyone else belongs to the CRM company. A proposal, demo or pilot can be offered by either side: write who does it only when the summary makes it clear.
- Fireflies' action items sometimes put the other side's task under one of our people. If the overview suggests the other company is doing it (they present, they propose, they introduce), or you cannot tell, do not give it to a Polynize person: put it in "unsure", for example "Not clear whether Polynize or Global Access Advisors is writing the proposal."

RULES
- Use only what the meeting summary and the given CRM record say. If the summary is thin, keep the output thin.
- Dates: the meeting was on the date given; turn "next Tuesday" or "end of the month" into a date from it. If no timing was said, due is null.
- next_steps: real commitments only, at most 6. Do not repeat an open action the CRM already has.
- people: only attendees from the CRM company whose name is written in the display name given or in the meeting summary. Never build a name from an email address. Leave out anyone already in the CRM (marked known).
- stage_ideas: only when the summary clearly shows the deal moved. They are suggestions for a person to approve; at most 1 per deal.
- Australian spelling. Plain text inside the strings, no markdown. ${NO_EM_DASH_INSTRUCTION}

${PRIVACY_RULES}`;
}

function payload(m: MeetingInput): string {
  const lines = [
    `MEETING: ${m.title}`,
    `DATE: ${m.date}`,
    `POLYNIZE PEOPLE: ${m.polynize.join(', ') || 'not recorded'}`,
    '',
  ];
  for (const c of m.companies) {
    lines.push(`CRM COMPANY: ${c.name} (id ${c.id}), status ${c.status ?? 'unknown'}, account lead ${c.owner ?? 'none'}`);
    lines.push(`  Attendees from it: ${c.people.map((p) => `${p.email}${p.displayName ? ` (display name ${p.displayName})` : ''}${p.known ? ` [known: ${p.known}]` : ''}`).join('; ')}`);
    if (c.openDeals.length) lines.push(`  Open deals: ${c.openDeals.map((d) => `${d.name} (id ${d.id}, stage ${d.stage})`).join('; ')}`);
    if (c.openActions.length) lines.push(`  Open actions: ${c.openActions.map((a) => `${a.task} (${a.owner}${a.due ? `, due ${a.due}` : ''})`).join('; ')}`);
  }
  if (m.wantToMeet.length) {
    lines.push('', `WANT TO MEET: ${m.wantToMeet.map((w) => `${w.name}${w.title ? `, ${w.title}` : ''} (${w.company})`).join('; ')}`);
  }
  if (m.crmCompanies?.length) lines.push('', `CRM COMPANIES: ${m.crmCompanies.join('; ')}`);
  lines.push('', 'FIREFLIES OVERVIEW:', m.overview?.trim() || '(none)', '', 'FIREFLIES ACTION ITEMS:', m.actionItems?.trim() || '(none)');
  return scrub(lines.join('\n')).slice(0, 14000);
}

/** The JSON out of a reply that may be wrapped in a code fence or have a sentence before it. */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  const s = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const v = JSON.parse(s.slice(start, end + 1)) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Every string that leaves here: trimmed, scrubbed, no em dash, no markdown, a sane length. */
export function clean(v: unknown, max = 400): string {
  if (typeof v !== 'string') return '';
  return stripEmDashes(scrub(v))
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/** A team first name or address to the team member's email; anything else is no owner. */
export function ownerEmail(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const s = v.trim().toLowerCase();
  const byEmail = teamMember(s);
  if (byEmail) return byEmail.email;
  return CRM_TEAM.find((m) => m.name.toLowerCase() === s)?.email ?? null;
}

/**
 * The model's answer, checked against what it was given. Pure, so the tests hold every rule: unknown
 * companies, addresses not in the meeting, owners off the team and malformed dates never get through.
 */
export function validate(raw: Record<string, unknown>, m: MeetingInput): Interpretation {
  const companyIds = new Set(m.companies.map((c) => c.id));
  const firstCompany = m.companies[0]?.id ?? '';
  const pickCompany = (v: unknown) => (typeof v === 'string' && companyIds.has(v) ? v : firstCompany);
  const attendeeCompany = new Map<string, string>();
  const known = new Set<string>();
  for (const c of m.companies) for (const p of c.people) {
    attendeeCompany.set(p.email.toLowerCase(), c.id);
    if (p.known) known.add(p.email.toLowerCase());
  }
  const dealIds = new Set(m.companies.flatMap((c) => c.openDeals.map((d) => d.id)));
  const date = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

  const nextSteps: NextStep[] = list(raw.next_steps)
    .map((x) => x as Record<string, unknown>)
    .map((x) => ({
      companyId: pickCompany(x.company_id),
      task: clean(x.task, 240),
      owner: ownerEmail(x.owner),
      due: date(x.due),
      whose: (x.whose === 'customer' ? 'customer' : 'polynize') as NextStep['whose'],
    }))
    .filter((s) => s.task && s.companyId)
    .slice(0, 6);

  /**
   * A NAME NEEDS EVIDENCE. Marrs's earlier ruling on Fireflies contacts: "aj@optio.capital" becoming a
   * contact called "Aj" is worse than blank. So a name is kept only when it is written in the meeting
   * (a display name or the summary), or the address itself is first.last. Anyone else from a CRM company
   * is listed as unnamed in the email instead of being added under a guessed name.
   */
  const evidence = [m.overview ?? '', m.actionItems ?? '', ...m.companies.flatMap((c) => c.people.map((p) => p.displayName ?? ''))].join(' ').toLowerCase();
  const said = (name: string) => !!name && new RegExp(`(^|[^\\p{L}])${name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'u').test(evidence);
  const fromAddress = (email: string): { first: string; last: string } | null => {
    const parts = email.split('@')[0].split('.');
    if (parts.length !== 2 || !parts.every((p) => /^[a-z][a-z'-]{1,}$/.test(p))) return null;
    const cap = (p: string) => p.charAt(0).toUpperCase() + p.slice(1);
    return { first: cap(parts[0]), last: cap(parts[1]) };
  };
  const seenPeople = new Set<string>();
  const people: NewPerson[] = [];
  for (const x of list(raw.people).map((p) => p as Record<string, unknown>)) {
    const email = typeof x.email === 'string' ? x.email.trim().toLowerCase() : '';
    const companyId = attendeeCompany.get(email);
    let firstName = clean(x.first_name, 60);
    let lastName = clean(x.last_name, 60);
    // Only someone who was actually in the meeting, from a CRM company, not already filed.
    if (!companyId || known.has(email) || seenPeople.has(email)) continue;
    const addr = fromAddress(email);
    if (!said(firstName)) {
      if (!addr) continue;
      firstName = addr.first;
      lastName = addr.last;
    } else if (lastName && !said(lastName) && addr?.last.toLowerCase() !== lastName.toLowerCase()) lastName = '';
    seenPeople.add(email);
    people.push({ companyId, email, firstName, lastName: lastName || undefined, title: clean(x.title, 120) || undefined });
  }
  // first.last addresses the model did not mention are still people from a CRM company: added by that name.
  for (const [email, companyId] of attendeeCompany) {
    if (known.has(email) || seenPeople.has(email)) continue;
    const addr = fromAddress(email);
    if (!addr) continue;
    seenPeople.add(email);
    people.push({ companyId, email, firstName: addr.first, lastName: addr.last });
  }
  const unnamed = [...attendeeCompany.keys()].filter((e) => !known.has(e) && !seenPeople.has(e));

  const stageIdeas: StageIdea[] = list(raw.stage_ideas)
    .map((x) => x as Record<string, unknown>)
    .map((x) => ({ dealId: typeof x.deal_id === 'string' ? x.deal_id : '', to: typeof x.to === 'string' ? x.to.trim().toLowerCase() : '', why: clean(x.why, 240) }))
    .filter((s) => dealIds.has(s.dealId) && STAGES.includes(s.to))
    .slice(0, 3);

  const strings = (v: unknown, n: number, max = 300) => list(v).map((s) => clean(s, max)).filter(Boolean).slice(0, n);
  // A connection must name someone on the want-to-meet list or a company already in the CRM.
  const anchors = [...m.wantToMeet.map((w) => w.name), ...(m.crmCompanies ?? [])].filter((a) => a.length > 2).map((a) => a.toLowerCase());
  const connections = strings(raw.connections, 4).filter((c) => anchors.some((a) => c.toLowerCase().includes(a)));
  const unsure = strings(raw.unsure, 4);
  if (unnamed.length) {
    unsure.push(`${unnamed.join(', ')} ${unnamed.length === 1 ? 'was' : 'were'} in "${clean(m.title, 120)}" but Pam could not tell ${unnamed.length === 1 ? 'their name' : 'their names'}, so ${unnamed.length === 1 ? 'they were' : 'they were'} not added as contacts.`);
  }

  return {
    activity: clean(raw.activity, 320) || `Meeting: ${clean(m.title, 160)}`,
    summary: strings(raw.summary, 5, 300),
    nextSteps,
    people,
    opportunity: clean(raw.opportunity, 400) || null,
    stageIdeas,
    compliance: strings(raw.compliance, 4),
    connections,
    unsure,
  };
}

/** One meeting in, Pam's reading of it out. A failed call returns the bare facts rather than nothing. */
export async function interpretMeeting(m: MeetingInput): Promise<Interpretation> {
  try {
    const res = await call({
      model: pamModel(),
      // The model thinks before it answers and that thinking counts against this limit: generous on purpose.
      max_tokens: 6000,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system() },
        { role: 'user', content: payload(m) },
      ],
    });
    const parsed = parseJsonObject(res.choices?.[0]?.message?.content ?? '');
    if (parsed) return validate(parsed, m);
  } catch (err) {
    console.error('[pam-daily] reading a meeting failed:', err instanceof Error ? err.message : err);
  }
  return {
    activity: `Meeting: ${clean(m.title, 160)} (Pam could not read the summary; open the transcript).`,
    summary: [],
    nextSteps: [],
    people: [],
    opportunity: null,
    stageIdeas: [],
    compliance: [],
    connections: [],
    unsure: ['Pam could not read this meeting, so nothing was written for it. She will try again tomorrow.'],
    failed: true,
  };
}
