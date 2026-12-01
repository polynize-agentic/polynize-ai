/**
 * PAM'S DAILY UPDATE, END TO END (D129). Server only.
 *
 * Each weekday morning: read the Fireflies meetings since the last run, keep only the ones with someone
 * from a CRM company (by email domain, nothing else), write what she learned into the CRM, look for
 * opportunities, and email the leadership team in Shourov's format.
 *
 * THE RULES THAT SHAPE THIS FILE
 * - Marrs: "don't change any information that's already in there that's been put there by a human."
 *   Pam only ever CREATES rows (a meeting link, a history note, actions, contacts), each marked as
 *   hers. She never updates or deletes a row, and a meeting a person already linked is left alone.
 * - Marrs: a meeting with nobody from a CRM company "is never saved, summarised or named." It is
 *   counted under its email domain, and personal addresses like Gmail are left out completely.
 * - Marrs, 2026-12-02: a company is not always in the CRM before the team speaks to them. So each
 *   not-in-CRM line in the email carries an "Add to the CRM" link, and Pam looks back two weeks every
 *   morning: once a person adds the company, its meeting is written up the next weekday morning.
 * - Stage and value changes stay suggestions in the email.
 * - A dry run writes nothing, marks nothing as read, saves no research, and emails Marrs only.
 * - Every run is logged: meetings read, CRM changes made, email sent.
 */
import { fetchMeetingSummary, fetchRecentMeetings, transcriptUrl, type FirefliesMeeting } from '../fireflies';
import { addMeeting, addNote, createRecord, loadCrm, type CrmData } from '../records';
import { isOpenStage, stageLabel, teamMember } from '../schema';
import { sendEmail } from '../../resend-client';
import { supabaseService } from '../../supabase';
import { buildDomainIndex, judgeMeeting, type MeetingVerdict } from './match';
import { interpretMeeting, type Interpretation, type MeetingInput } from './interpret';
import { research, type ResearchCompany } from './research';
import { renderDigest, type Change, type DigestInput } from './render';
import {
  allowedRecipient,
  finishRun,
  fingerprint,
  getSettings,
  insightsFor,
  markSeen,
  OPERATOR,
  recipientsFor,
  saveInsights,
  seenSet,
  startRun,
} from './store';

/* ------------------------------------------------------------------ time, in Melbourne */

const TZ = 'Australia/Melbourne';

export function melbourneParts(now: Date = new Date()): { date: string; hour: number; weekday: number } {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false, weekday: 'short' });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(String(p.weekday));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, weekday };
}

/** The scheduler wakes twice (daylight saving moves 07:30 Melbourne between 20:30 and 21:30 UTC); only 7am runs. */
export function isRunHour(now: Date = new Date()): boolean {
  const { hour, weekday } = melbourneParts(now);
  return hour === 7 && weekday >= 1 && weekday <= 5;
}

/** Midnight at the start of today in Melbourne, as an instant, for "has today's run happened". */
export function startOfMelbourneDay(now: Date = new Date()): Date {
  const { date } = melbourneParts(now);
  // Try both offsets Melbourne uses and keep the one that lands on its own midnight.
  for (const off of ['+11:00', '+10:00']) {
    const d = new Date(`${date}T00:00:00${off}`);
    if (melbourneParts(d).date === date && melbourneParts(d).hour === 0) return d;
  }
  return new Date(`${date}T00:00:00+10:00`);
}

function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.UTC(+fromIso.slice(0, 4), +fromIso.slice(5, 7) - 1, +fromIso.slice(8, 10));
  const b = Date.UTC(+toIso.slice(0, 4), +toIso.slice(5, 7) - 1, +toIso.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

/* ------------------------------------------------------------------ where meetings come from */

export type MeetingSource = {
  /** Meetings that started inside the window, any order. */
  list(from: Date, to: Date): Promise<FirefliesMeeting[]>;
  summary(id: string): Promise<{ overview?: string; actionItems?: string } | null>;
};

function meetingTime(m: FirefliesMeeting): number {
  const t = m.dateString ? Date.parse(m.dateString) : NaN;
  return Number.isFinite(t) ? t : NaN;
}

/** Fireflies, newest first, paged until the meetings are older than the window. */
export function firefliesSource(): MeetingSource {
  return {
    async list(from, to) {
      const out: FirefliesMeeting[] = [];
      for (let page = 0; page < 8; page += 1) {
        const batch = await fetchRecentMeetings({ limit: 50, skip: page * 50 });
        for (const m of batch) {
          const t = meetingTime(m);
          if (t >= from.getTime() && t <= to.getTime()) out.push(m);
        }
        const oldest = Math.min(...batch.map(meetingTime).filter(Number.isFinite));
        if (batch.length < 50 || !(oldest >= from.getTime())) break;
      }
      return out;
    },
    summary: fetchMeetingSummary,
  };
}

/* ------------------------------------------------------------------ small helpers */

async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next;
        next += 1;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

function sameTask(a: string, b: string): boolean {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
  return n(a) === n(b);
}

function personName(email: string, names: Record<string, string> | undefined): string {
  const t = teamMember(email);
  if (t) return t.name;
  if (names?.[email]) return names[email];
  const local = email.split('@')[0] ?? email;
  return local.charAt(0).toUpperCase() + local.slice(1);
}

function consoleOrigin(): string {
  const raw = process.env.PAM_CONSOLE_ORIGIN?.trim();
  return raw ? raw.replace(/\/+$/, '') : 'https://pam.polynize.ai';
}


/** At most this many CRM meetings are read in one run; the rest wait for tomorrow, unread. */
export const MAX_MEETINGS = 15;
/** How far back every run looks, so a company added to the CRM after the meeting is still caught. */
export const LOOK_BACK_DAYS = 14;
const STALL_DAYS = 14;

/* ------------------------------------------------------------------ the pure middle: the day's findings */

export type Matched = { meeting: FirefliesMeeting; verdict: MeetingVerdict; date: string };

/** Open deals with nothing on them, their company's history or their actions for 14 days or more. */
export function stalledDeals(data: CrmData, today: string, touchedToday: Set<string>): DigestInput['stalled'] {
  const companyName = new Map(data.companies.map((c) => [c.id, c.name]));
  const latest = new Map<string, string>();
  const bump = (key: string, iso: unknown) => {
    if (typeof iso !== 'string' || !iso) return;
    const d = iso.slice(0, 10);
    if (!latest.has(key) || (latest.get(key) as string) < d) latest.set(key, d);
  };
  for (const n of data.notes) bump(`c:${n.company_id}`, (n as { occurred_at?: string }).occurred_at ?? (n as { created_at?: string }).created_at);
  for (const m of data.meetings) bump(`c:${m.company_id}`, m.met_at ?? m.created_at);
  for (const a of data.actions) {
    if (a.deal_id) {
      bump(`d:${a.deal_id}`, a.created_at);
      bump(`d:${a.deal_id}`, a.completed_at);
    }
  }
  const out: DigestInput['stalled'] = [];
  for (const d of data.deals) {
    if (!isOpenStage(d.stage) || touchedToday.has(d.company_id)) continue;
    const dates = [String(d.updated_at ?? ''), String(d.created_at ?? ''), latest.get(`d:${d.id}`) ?? '', latest.get(`c:${d.company_id}`) ?? '']
      .map((s) => s.slice(0, 10))
      .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s))
      .sort();
    const last = dates[dates.length - 1];
    if (!last) continue;
    const days = daysBetween(last, today);
    if (days >= STALL_DAYS) {
      out.push({ companyId: d.company_id, companyName: companyName.get(d.company_id) ?? 'Unknown company', dealName: d.name, stage: stageLabel(d.stage), days, owner: d.owner ?? null });
    }
  }
  return out.sort((a, b) => b.days - a.days).slice(0, 10);
}

/** Open actions due today or earlier, most overdue first. */
export function dueActions(data: CrmData, today: string): DigestInput['dueActions'] {
  const companyName = new Map(data.companies.map((c) => [c.id, c.name]));
  return data.actions
    .filter((a) => a.status !== 'done' && typeof a.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.due) && a.due <= today)
    .map((a) => ({ owner: a.owner ?? null, task: a.task, due: a.due as string, companyId: a.company_id, companyName: companyName.get(a.company_id) ?? 'Unknown company', overdueDays: daysBetween(a.due as string, today) }))
    .sort((a, b) => b.overdueDays - a.overdueDays)
    .slice(0, 15);
}

/**
 * Connections Pam can see without a model: someone on the want-to-meet list works at a company met today,
 * or a team member met an account somebody else leads.
 */
export function teamConnections(data: CrmData, matched: Matched[]): string[] {
  const out: string[] = [];
  const byId = new Map(data.companies.map((c) => [c.id, c]));
  for (const { verdict } of matched) {
    const metBy = verdict.internal.map((e) => teamMember(e)).filter((t): t is NonNullable<typeof t> => !!t);
    for (const companyId of verdict.byCompany.keys()) {
      const c = byId.get(companyId);
      if (!c) continue;
      const lead = teamMember(c.owner as string | undefined);
      const others = metBy.filter((t) => t.email !== lead?.email);
      if (lead && others.length && !metBy.some((t) => t.email === lead.email)) {
        out.push(`${others.map((t) => t.name).join(' and ')} met ${c.name}; ${lead.name} leads the account.`);
      }
      const wanted = data.contacts.filter((p) => p.company_id === companyId && String(p.want_to_meet ?? '') === 'yes');
      for (const p of wanted) {
        const who = metBy.map((t) => t.name).join(' and ') || 'The team';
        out.push(`${[p.first_name, p.last_name].filter(Boolean).join(' ')} at ${c.name} is on the want-to-meet list, and ${who} just met ${c.name}: ask for an introduction.`);
      }
    }
  }
  return [...new Set(out)].slice(0, 6);
}

/* ------------------------------------------------------------------ the run */

export type RunOptions = {
  dry: boolean;
  trigger: 'schedule' | 'manual';
  /** Dry runs only: how far back to read. */
  days?: number;
  source?: MeetingSource;
  now?: Date;
  /** False renders the email without sending it (the local preview). */
  send?: boolean;
  /** False skips the run log, for the local preview with no database for Pam's tables. */
  log?: boolean;
  /** For the local preview: the CRM as read some other way. */
  data?: CrmData;
};

export type RunResult = {
  runId: string | null;
  dry: boolean;
  window: { from: string; to: string };
  meetingsRead: number;
  meetingsMatched: number;
  meetingsNotInCrm: number;
  changes: Change[];
  email: { to: string[]; status: string; subject: string };
  html: string;
  text: string;
};

export async function runDaily(opts: RunOptions): Promise<RunResult> {
  const now = opts.now ?? new Date();
  const started = Date.now();
  const today = melbourneParts(now).date;
  const log = opts.log !== false;
  const source = opts.source ?? firefliesSource();
  const settings = log ? await getSettings() : { mode: 'off' as const, audience: 'marrs' as const, live_since: null };

  // The window: the last two weeks, every time. A meeting already written up is skipped by the read
  // list; one counted as not in the CRM is looked at again, in case its company has been added since.
  const days = opts.dry ? Math.min(Math.max(opts.days ?? LOOK_BACK_DAYS, 1), LOOK_BACK_DAYS) : LOOK_BACK_DAYS;
  const from = new Date(now.getTime() - days * 86_400_000);
  const runId = log ? await startRun({ dry: opts.dry, trigger: opts.trigger, window_from: from.toISOString(), window_to: now.toISOString() }) : null;

  try {
    const data = opts.data ?? (await loadCrm());
    const idx = buildDomainIndex(
      data.companies.map((c) => ({ id: c.id, name: c.name, website: (c.website as string | null) ?? null, email_domains: (c.email_domains as string | null) ?? null })),
      data.contacts.map((p) => ({ company_id: p.company_id, email: (p.email as string | null) ?? null }))
    );
    const byId = new Map(data.companies.map((c) => [c.id, c]));

    const all = (await source.list(from, now)).filter((m) => m.id).sort((a, b) => meetingTime(a) - meetingTime(b));
    // true: written up before, never read again. false: counted as not in the CRM before, so it is only
    // taken further if its company is in the CRM now, and is not counted or listed a second time.
    const seen = log && !opts.dry ? await seenSet(all.map((m) => fingerprint(m.id))) : new Map<string, boolean>();
    const candidates = all.filter((m) => seen.get(fingerprint(m.id)) !== true);
    const fresh: FirefliesMeeting[] = [];

    const matched: Matched[] = [];
    const notInCrm = new Map<string, { domains: string[]; count: number }>();
    const unsure: string[] = [];
    const ambiguousSeen = new Set<string>();
    const readRows: { fingerprint: string; matched: boolean }[] = [];
    let overflow = 0;

    for (const m of candidates) {
      const verdict = judgeMeeting(m.attendees, idx);
      const counted = seen.has(fingerprint(m.id));
      if (counted && verdict.kind !== 'crm') continue;
      fresh.push(m);
      // One line per group of domains, so a firm whose people use two addresses is one meeting, not two.
      if (verdict.notInCrm.length && !counted) {
        const domains = [...verdict.notInCrm].sort();
        const key = domains.join(' and ');
        const prev = notInCrm.get(key);
        notInCrm.set(key, { domains, count: (prev?.count ?? 0) + 1 });
      }
      for (const a of verdict.ambiguous) {
        if (ambiguousSeen.has(a.domain)) continue;
        ambiguousSeen.add(a.domain);
        const names = a.companyIds.map((id) => byId.get(id)?.name ?? 'a company').join(' and ');
        unsure.push(`People from ${a.domain} were in a meeting, and that address is recorded on both ${names}. Pam wrote nothing for them: put ${a.domain} in the Email domains field of the right company.`);
      }
      if (verdict.kind !== 'crm') {
        readRows.push({ fingerprint: fingerprint(m.id), matched: false });
        continue;
      }
      if (matched.length >= MAX_MEETINGS) {
        overflow += 1;
        continue;
      }
      const t = meetingTime(m);
      matched.push({ meeting: m, verdict, date: Number.isFinite(t) ? melbourneParts(new Date(t)).date : today });
    }
    if (overflow) unsure.push(`${overflow} more ${overflow === 1 ? 'meeting' : 'meetings'} with CRM companies will be read in the next update.`);

    /* ---- read each CRM meeting */
    const wantToMeetAll = data.contacts
      .filter((p) => String(p.want_to_meet ?? '') === 'yes')
      .map((p) => ({ name: [p.first_name, p.last_name].filter(Boolean).join(' '), title: (p.title as string | undefined) ?? undefined, company: byId.get(p.company_id)?.name ?? '', companyId: p.company_id }))
      .slice(0, 25);

    const inputs: MeetingInput[] = matched.map(({ meeting, verdict, date }) => ({
      firefliesId: meeting.id,
      title: meeting.title,
      date,
      url: transcriptUrl(meeting.id),
      polynize: verdict.internal.map((e) => personName(e, meeting.names)),
      companies: [...verdict.byCompany].map(([cid, emails]) => {
        const c = byId.get(cid);
        return {
          id: cid,
          name: c?.name ?? 'Unknown company',
          status: (c?.status as string | undefined) ?? null,
          owner: c?.owner ? personName(String(c.owner), undefined) : null,
          people: emails.map((email) => {
            const k = data.contacts.find((p) => String(p.email ?? '').toLowerCase() === email);
            return { email, displayName: meeting.names?.[email], known: k ? [k.first_name, k.last_name, k.title].filter(Boolean).join(', ') : undefined };
          }),
          openDeals: data.deals.filter((d) => d.company_id === cid && isOpenStage(d.stage)).map((d) => ({ id: d.id, name: d.name, stage: d.stage })),
          openActions: data.actions
            .filter((a) => a.company_id === cid && a.status !== 'done')
            .slice(0, 10)
            .map((a) => ({ task: a.task, owner: a.owner ? personName(String(a.owner), undefined) : 'unassigned', due: (a.due as string | null) ?? null })),
        };
      }),
      wantToMeet: wantToMeetAll,
      crmCompanies: data.companies.map((c) => c.name),
    }));

    const readings: Interpretation[] = await pool(inputs, 3, async (inp) => {
      const s = await source.summary(inp.firefliesId).catch(() => null);
      return interpretMeeting({ ...inp, overview: s?.overview, actionItems: s?.actionItems });
    });

    /* ---- write to the CRM: create only, marked as Pam's */
    const changes: Change[] = [];
    const activity: DigestInput['activity'] = [];
    const newActions: DigestInput['newActions'] = [];
    const conrad: DigestInput['conrad'] = [];
    const stageIdeas: DigestInput['stageIdeas'] = [];
    const connections: string[] = [];
    const hints: string[] = [];
    const todayByCompany = new Map<string, string[]>();
    const meetingsWithLinks = data.meetings as (typeof data.meetings[number] & { fireflies_id?: string | null })[];

    for (let i = 0; i < matched.length; i += 1) {
      const { meeting, verdict, date } = matched[i];
      const r = readings[i];
      const inp = inputs[i];
      const primary = inp.companies[0];
      activity.push({ line: r.activity, companyId: primary?.id ?? null, companyName: primary?.name ?? null, url: inp.url });
      for (const c of inp.companies) todayByCompany.set(c.id, [...(todayByCompany.get(c.id) ?? []), r.activity]);
      for (const f of r.compliance) conrad.push({ companyId: primary.id, companyName: primary.name, flag: f });
      connections.push(...r.connections);
      unsure.push(...r.unsure);
      if (r.opportunity) hints.push(`${primary.name}: ${r.opportunity}`);
      for (const s of r.stageIdeas) {
        const d = data.deals.find((x) => x.id === s.dealId);
        if (d && d.stage !== s.to) stageIdeas.push({ companyId: d.company_id, companyName: byId.get(d.company_id)?.name ?? '', dealName: d.name, from: stageLabel(d.stage), to: stageLabel(s.to), why: s.why });
      }

      if (r.failed) continue;
      let wroteAll = true;
      const firstTeam = verdict.internal.map((e) => teamMember(e)?.email).find(Boolean) ?? null;

      for (const c of inp.companies) {
        const company = byId.get(c.id);
        // A meeting a person already linked to this company is theirs: Pam adds nothing to it.
        if (meetingsWithLinks.some((x) => x.company_id === c.id && x.fireflies_id === meeting.id)) continue;
        const status: Change['status'] = opts.dry ? 'would' : 'done';
        const record = async (kind: Change['kind'], text: string, write: () => Promise<{ ok: boolean; id?: string }>) => {
          if (opts.dry) {
            changes.push({ kind, companyId: c.id, companyName: c.name, text, status });
            return null;
          }
          const res = await write().catch(() => ({ ok: false }) as { ok: boolean; id?: string });
          changes.push({ kind, companyId: c.id, companyName: c.name, text, status: res.ok ? 'done' : 'failed' });
          if (!res.ok) wroteAll = false;
          return res.ok ? (res.id ?? null) : null;
        };

        const meetingId = await record('meeting', `${meeting.title} (${date})`, async () => {
          const res = await addMeeting(c.id, { title: meeting.title, url: inp.url, met_at: date, fireflies_id: meeting.id }, 'pam');
          if (res.ok) {
            const attendees = [...verdict.internal, ...c.people.map((p) => p.email)].map((email) => ({ email, name: personName(email, meeting.names) }));
            await supabaseService().from('crm_meetings').update({ attendees }).eq('id', res.id);
          }
          return res;
        });

        if (r.summary.length) {
          const body = ['Pam\'s summary of the meeting:', ...r.summary.map((l) => `- ${l}`)].join('\n');
          await record('note', r.summary[0], () =>
            addNote({ company_id: c.id, meeting_id: meetingId ?? undefined, kind: 'meeting', title: meeting.title, body, occurred_at: date, source: 'fireflies' }, 'pam')
          );
        }

        for (const s of r.nextSteps.filter((x) => x.companyId === c.id)) {
          if (data.actions.some((a) => a.company_id === c.id && a.status !== 'done' && sameTask(a.task, s.task))) continue;
          const owner = s.owner ?? (company?.owner as string | null | undefined) ?? firstTeam;
          newActions.push({ owner, task: s.task, due: s.due, companyId: c.id, companyName: c.name, whose: s.whose });
          await record('action', `${s.task}${s.due ? `, due ${s.due}` : ''}`, () =>
            createRecord(
              'action',
              {
                task: s.task,
                company_id: c.id,
                owner: owner ?? '',
                due: s.due ?? '',
                status: 'todo',
                source: 'fireflies',
                party: s.whose,
                meeting_url: inp.url,
                notes: `Added by Pam from the meeting "${meeting.title}" on ${date}.`,
              },
              'pam'
            )
          );
        }

        for (const p of r.people.filter((x) => x.companyId === c.id)) {
          if (data.contacts.some((k) => String(k.email ?? '').toLowerCase() === p.email)) continue;
          const name = [p.firstName, p.lastName].filter(Boolean).join(' ');
          await record('contact', `${name}${p.title ? `, ${p.title}` : ''} (${p.email})`, async () => {
            const res = await createRecord(
              'contact',
              { first_name: p.firstName, last_name: p.lastName ?? '', title: p.title ?? '', email: p.email, company_id: c.id, owner: (company?.owner as string | undefined) ?? '', notes: `Met in "${meeting.title}" on ${date}. Added by Pam.` },
              'pam'
            );
            if (res.ok) await supabaseService().from('crm_contacts').update({ source: 'pam', source_meeting_id: meetingId }).eq('id', res.id);
            return res;
          });
        }
      }
      if (wroteAll) readRows.push({ fingerprint: fingerprint(meeting.id), matched: true });
    }

    /* ---- the rest of what she noticed */
    const touchedToday = new Set(todayByCompany.keys());
    connections.unshift(...teamConnections(data, matched));

    // Research: the accounts met today first, then the Tier 1 accounts she has looked at least recently.
    let opportunities: DigestInput['opportunities'] = [];
    let facts: Awaited<ReturnType<typeof research>>['facts'] = [];
    if (Date.now() - started < 170_000) {
      const metIds = [...touchedToday].slice(0, 4);
      const tier1 = data.companies.filter((c) => String(c.tier ?? '') === '1' && !touchedToday.has(c.id)).map((c) => c.id);
      const prior = log ? await insightsFor([...metIds, ...tier1], 400) : [];
      const lastLooked = new Map<string, string>();
      for (const f of prior) if (f.company_id && !lastLooked.has(f.company_id)) lastLooked.set(f.company_id, f.found_at ?? '');
      const rota = tier1.sort((a, b) => (lastLooked.get(a) ?? '').localeCompare(lastLooked.get(b) ?? '')).slice(0, Math.max(0, 5 - metIds.length));
      const focus = [...metIds, ...rota];
      const companies: ResearchCompany[] = focus.map((id) => {
        const c = byId.get(id);
        return {
          id,
          name: c?.name ?? '',
          owner: (c?.owner as string | null | undefined) ?? null,
          status: (c?.status as string | undefined) ?? null,
          tier: (c?.tier as string | undefined) ?? null,
          website: (c?.website as string | undefined) ?? null,
          today: todayByCompany.get(id),
          openDeals: data.deals.filter((d) => d.company_id === id && isOpenStage(d.stage)).map((d) => `${d.name} (${stageLabel(d.stage)})`),
          people: data.contacts.filter((p) => p.company_id === id).slice(0, 12).map((p) => [[p.first_name, p.last_name].filter(Boolean).join(' '), p.title].filter(Boolean).join(', ')),
        };
      });
      const r = await research({ date: today, companies, wantToMeet: wantToMeetAll.slice(0, 15), hints: [...hints, ...connections].slice(0, 12), prior: prior.filter((f) => f.company_id && focus.includes(f.company_id)) });
      facts = r.facts;
      opportunities = r.opportunities.map((p) => ({ ...p, companyName: p.companyId ? byId.get(p.companyId)?.name ?? null : null }));
    } else {
      unsure.push('Pam ran short of time this morning, so she skipped the opportunity research.');
    }
    if (log && !opts.dry && runId && facts.length) await saveInsights(facts.map((f) => ({ ...f, run_id: runId })));

    /* ---- the email */
    const liveDays = settings.live_since ? daysBetween(melbourneParts(new Date(settings.live_since)).date, today) : null;
    const digest: DigestInput = {
      date: today,
      dry: opts.dry,
      origin: consoleOrigin(),
      // Pam's picture from the console's own host: polynize.ai now redirects (D127); static files on pam are served as is.
      imageOrigin: consoleOrigin(),
      meetingsRead: fresh.length,
      meetingsMatched: matched.length,
      activity,
      newActions,
      dueActions: dueActions(data, today),
      opportunities,
      stalled: stalledDeals(data, today, touchedToday),
      conrad,
      connections: [...new Set(connections)].slice(0, 8),
      unsure: [...new Set(unsure)].slice(0, 10),
      notInCrm: [...notInCrm].map(([domain, n]) => ({ domain, domains: n.domains, count: n.count })).sort((a, b) => b.count - a.count),
      stageIdeas,
      changes,
      audienceReminder: !opts.dry && settings.mode === 'live' && settings.audience === 'marrs' && (liveDays ?? 0) >= 14,
      liveDays,
    };
    const { subject, html, text } = renderDigest(digest);

    const to = recipientsFor(settings.audience, opts.dry).filter(allowedRecipient);
    let emailStatus = 'not sent (preview)';
    if (opts.send !== false) emailStatus = await sendAsPam({ to, subject, html, text });

    if (log && !opts.dry && runId) await markSeen(readRows.map((r) => ({ ...r, run_id: runId })));
    const result: RunResult = {
      runId,
      dry: opts.dry,
      window: { from: from.toISOString(), to: now.toISOString() },
      meetingsRead: fresh.length,
      meetingsMatched: matched.length,
      meetingsNotInCrm: fresh.length - matched.length - overflow,
      changes,
      email: { to, status: emailStatus, subject },
      html,
      text,
    };
    if (log && runId) {
      await finishRun(runId, {
        meetings_read: result.meetingsRead,
        meetings_matched: result.meetingsMatched,
        meetings_not_in_crm: result.meetingsNotInCrm,
        changes,
        email_to: to,
        email_status: emailStatus,
        digest_html: html,
      });
    }
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (log && runId) await finishRun(runId, { error: message.slice(0, 1000) });
    throw err;
  }
}

/* ------------------------------------------------------------------ sending, as Pam */

/**
 * From Pam's own address, falling back to the console's usual sender if pam@polynize.ai is refused
 * (Marrs: "I'm not sure if Pam@polynize.ai actually works, but we can test that"). Every address is
 * checked against the four allowed ones a final time here, whatever the caller passed.
 */
export async function sendAsPam(m: { to: string[]; subject: string; html: string; text: string }): Promise<string> {
  const to = m.to.filter(allowedRecipient);
  if (!to.length) return 'not sent: no allowed recipient';
  const pamFrom = process.env.PAM_FROM?.trim() || 'Pam <pam@polynize.ai>';
  try {
    const r = await sendEmail({ ...m, to, from: pamFrom, replyTo: OPERATOR });
    return r.status === 'sent' ? `sent from ${pamFrom}` : 'not sent: email is switched off (RESEND_ENABLED)';
  } catch (err) {
    const first = err instanceof Error ? err.message : String(err);
    try {
      const r = await sendEmail({ ...m, to, replyTo: OPERATOR });
      return r.status === 'sent' ? `sent from the console's usual address (${pamFrom} was refused: ${first.slice(0, 160)})` : 'not sent: email is switched off (RESEND_ENABLED)';
    } catch (err2) {
      return `not sent: ${(err2 instanceof Error ? err2.message : String(err2)).slice(0, 200)}`;
    }
  }
}

/** The "does pam@polynize.ai work" check: one short email to Marrs, nothing else. */
export async function sendTestEmail(): Promise<string> {
  const subject = 'Pam can send email';
  const text = 'This is a test from Pam, the CRM assistant. If it arrived from pam@polynize.ai, her daily update can send as her.';
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:15px;line-height:1.6;color:#16181d"><p>${text}</p></div>`;
  return sendAsPam({ to: [OPERATOR], subject, html, text });
}
