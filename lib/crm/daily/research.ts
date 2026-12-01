/**
 * PAM'S OPPORTUNITIES (D129). Server only.
 *
 * Shourov, on his template: the Opportunities section "is the real value and needs some deep research
 * potentially, or it can save its research and build on it." So she does both. Each morning she looks
 * into a handful of accounts (the ones met that day first, then Tier 1 accounts she has looked at least
 * recently, so the whole priority list is covered in turn), searches the web a few times, keeps every
 * fact she finds with its source, and is handed those saved facts again next time instead of starting
 * from nothing.
 *
 * What she writes is in Shourov's shape: "Owner: action." then one sentence of why.
 */
import { call, pamModel, webSearch, type ApiMessage } from '../pam';
import { CRM_TEAM } from '../schema';
import { NO_EM_DASH_INSTRUCTION } from '../../em-dash';
import { clean, ownerEmail, parseJsonObject, PRIVACY_RULES } from './interpret';
import type { Insight } from './store';

export type Opportunity = { owner: string | null; action: string; why: string; companyId: string | null; sourceUrl?: string };

export type ResearchCompany = {
  id: string;
  name: string;
  owner: string | null;
  status?: string | null;
  tier?: string | null;
  website?: string | null;
  /** What happened in their meetings since the last update, if they were met. */
  today?: string[];
  openDeals: string[];
  /** Their people the team already knows, by name and title. */
  people: string[];
};

export type ResearchInput = {
  date: string;
  companies: ResearchCompany[];
  wantToMeet: { name: string; title?: string; company: string; companyId: string }[];
  hints: string[];
  prior: Insight[];
};

export type ResearchResult = { opportunities: Opportunity[]; facts: Insight[]; searches: number };

const MAX_SEARCHES = 4;
const MAX_ROUNDS = 7;

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'search_web',
      description: 'Search the web. One specific question; returns findings with their sources.',
      parameters: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_fact',
      description: 'Keep one fact you found for next time, with the page it came from. Only facts from a search result, never from memory.',
      parameters: {
        type: 'object',
        properties: {
          company_id: { type: 'string' },
          subject: { type: 'string', description: 'A person or topic, e.g. "Gary Wingrove" or "new CEO".' },
          fact: { type: 'string' },
          source_url: { type: 'string' },
          source_title: { type: 'string' },
        },
        required: ['company_id', 'fact', 'source_url'],
      },
    },
  },
];

function system(): string {
  const team = CRM_TEAM.map((m) => m.name).join(', ');
  return `You are Pam, the assistant inside Polynize's CRM, finding business-development opportunities for the leadership team's morning update. Polynize sells an AI workforce-capability platform to large organisations, often through partners. The team: ${team}.

Look for openings the team can act on this week: a route to someone on the want-to-meet list, a leadership change, a merger or acquisition, a new contract or tender, an expansion, a partner who could introduce us, a company that just took over work from another. Use search_web (at most ${MAX_SEARCHES} searches in all, so make each one count), and save_fact for anything worth keeping. Build on the saved facts you are given rather than searching for them again.

When you are done, answer with one JSON object, nothing else:
{"opportunities": [{"owner": "a team first name", "action": "What to do, verb first, naming the person or company. One sentence.", "why": "One sentence of context, with where it came from.", "company_id": "the CRM id it concerns, or null", "source_url": "the page it came from, or null"}]}

At most 5, best first. An opportunity is a new opening, not a restatement of a next step already agreed in a meeting. Each must rest on something in the CRM record, the recent meetings, a saved fact or a search result: never on general knowledge. The owner is the account lead unless someone else is clearly better placed. If there is nothing worth acting on, return an empty list. Australian spelling, plain text, no markdown. ${NO_EM_DASH_INSTRUCTION}

${PRIVACY_RULES}`;
}

function brief(input: ResearchInput): string {
  const lines = [`TODAY: ${input.date}`, ''];
  for (const c of input.companies) {
    lines.push(`COMPANY: ${c.name} (id ${c.id}), account lead ${c.owner ?? 'none'}, status ${c.status ?? 'unknown'}${c.tier ? `, Tier ${c.tier}` : ''}${c.website ? `, ${c.website}` : ''}`);
    if (c.today?.length) lines.push(`  Met since the last update: ${c.today.join(' | ')}`);
    if (c.openDeals.length) lines.push(`  Open deals: ${c.openDeals.join('; ')}`);
    if (c.people.length) lines.push(`  People we know there: ${c.people.join('; ')}`);
    const saved = input.prior.filter((f) => f.company_id === c.id).slice(0, 8);
    if (saved.length) lines.push(`  Saved facts: ${saved.map((f) => `${f.subject ? `${f.subject}: ` : ''}${f.fact} (${f.found_at?.slice(0, 10) ?? 'earlier'})`).join(' | ')}`);
  }
  if (input.wantToMeet.length) lines.push('', `WANT TO MEET: ${input.wantToMeet.map((w) => `${w.name}${w.title ? `, ${w.title}` : ''} (${w.company})`).join('; ')}`);
  if (input.hints.length) lines.push('', `HINTS FROM THE MEETINGS SINCE THE LAST UPDATE: ${input.hints.join(' | ')}`);
  return lines.join('\n').slice(0, 16000);
}

/**
 * The opportunities, checked: an owner off the team becomes the account lead, an unknown company id is
 * dropped to none, and a source must be a page she actually saw this run or one saved before.
 */
export function validateOpportunities(raw: Record<string, unknown> | null, input: ResearchInput, seenUrls: Set<string>): Opportunity[] {
  const ids = new Map(input.companies.map((c) => [c.id, c]));
  const items = Array.isArray(raw?.opportunities) ? (raw?.opportunities as Record<string, unknown>[]) : [];
  const out: Opportunity[] = [];
  for (const x of items) {
    const action = clean(x.action, 300);
    if (!action) continue;
    const companyId = typeof x.company_id === 'string' && ids.has(x.company_id) ? x.company_id : null;
    const owner = ownerEmail(x.owner) ?? (companyId ? ids.get(companyId)?.owner ?? null : null);
    const url = typeof x.source_url === 'string' && seenUrls.has(x.source_url) ? x.source_url : undefined;
    out.push({ owner, action, why: clean(x.why, 400), companyId, sourceUrl: url });
    if (out.length === 5) break;
  }
  return out;
}

export async function research(input: ResearchInput): Promise<ResearchResult> {
  if (!input.companies.length && !input.wantToMeet.length) return { opportunities: [], facts: [], searches: 0 };
  const facts: Insight[] = [];
  const seenUrls = new Set<string>(input.prior.map((f) => f.source_url).filter((u): u is string => !!u));
  const companyIds = new Set(input.companies.map((c) => c.id).concat(input.wantToMeet.map((w) => w.companyId)));
  let searches = 0;
  const msgs: ApiMessage[] = [
    { role: 'system', content: system() },
    { role: 'user', content: brief(input) },
  ];

  try {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const res = await call({ model: pamModel(), max_tokens: 6000, messages: msgs, tools: TOOLS, tool_choice: 'auto' });
      const msg = res.choices?.[0]?.message;
      if (!msg) break;
      const calls = msg.tool_calls ?? [];
      if (!calls.length) {
        return { opportunities: validateOpportunities(parseJsonObject(msg.content ?? ''), input, seenUrls), facts, searches };
      }
      msgs.push({ role: 'assistant', content: msg.content ?? null, tool_calls: calls });
      for (const tc of calls) {
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(tc.function.arguments || '{}') as Record<string, unknown>;
        } catch {
          args = {};
        }
        let result: unknown;
        if (tc.function.name === 'search_web') {
          if (searches >= MAX_SEARCHES) result = { error: 'No searches left. Answer from what you have.' };
          else {
            searches += 1;
            try {
              const r = await webSearch(String(args.question ?? '').slice(0, 500));
              for (const s of r.sources) seenUrls.add(s.url);
              result = r;
            } catch (err) {
              result = { error: err instanceof Error ? err.message : 'The search failed.' };
            }
          }
        } else if (tc.function.name === 'save_fact') {
          const url = typeof args.source_url === 'string' ? args.source_url : '';
          const companyId = typeof args.company_id === 'string' && companyIds.has(args.company_id) ? args.company_id : null;
          const fact = clean(args.fact, 500);
          // Kept only with a source she was actually shown: a fact with no page behind it is not kept.
          if (!fact || !seenUrls.has(url)) result = { error: 'Save only facts from a search result, with its source_url.' };
          else if (facts.length >= 12) result = { error: 'That is enough facts for one morning.' };
          else {
            facts.push({ company_id: companyId, subject: clean(args.subject, 120) || null, fact, source_url: url, source_title: clean(args.source_title, 200) || null });
            result = { saved: true };
          }
        } else {
          result = { error: `Unknown tool ${tc.function.name}` };
        }
        msgs.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result).slice(0, 16000) });
      }
    }
    msgs.push({ role: 'user', content: 'Stop using tools now and give the JSON answer from what you have.' });
    const last = await call({ model: pamModel(), max_tokens: 4000, messages: msgs, response_format: { type: 'json_object' } });
    return { opportunities: validateOpportunities(parseJsonObject(last.choices?.[0]?.message?.content ?? ''), input, seenUrls), facts, searches };
  } catch (err) {
    console.error('[pam-daily] research failed:', err instanceof Error ? err.message : err);
    return { opportunities: [], facts, searches };
  }
}
