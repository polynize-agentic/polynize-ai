/** PAM'S DAILY UPDATE (D129): which meetings she may touch, what she keeps out, who she may email, and the email itself. */
import { buildDomainIndex, judgeMeeting, parseDomains, hostOf, scrub, companiesForDomain, domainsToAdd } from '../daily/match';
import { validate, parseJsonObject, ownerEmail, clean, type MeetingInput } from '../daily/interpret';
import { validateOpportunities, type ResearchInput } from '../daily/research';
import { renderDigest, shortDate, subjectFor, notInCrmLine, addToCrmUrl, type DigestInput } from '../daily/render';
import { recipientsFor, allowedRecipient, LEADERSHIP, fingerprint } from '../daily/store';
import { melbourneParts, isRunHour, startOfMelbourneDay, stalledDeals, dueActions, teamConnections, LOOK_BACK_DAYS } from '../daily/run';
import type { CrmData } from '../records';
import { toResponsesBody, fromResponses } from '../pam-openai';

let pass = 0;
let fail = 0;
const ok = (n: string, c: boolean, x = '') => {
  if (c) pass += 1;
  else {
    fail += 1;
    console.log(`FAIL ${n} ${x}`);
  }
};
const eq = (n: string, got: unknown, want: unknown) => ok(n, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}`);

/* ---------------- matching by email domain only */

eq('domains are read loosely', parseDomains('BDO.com.au, @bdo.global; https://www.bdo.com/au'), ['bdo.com.au', 'bdo.global', 'bdo.com']);
eq('a website becomes its host', hostOf('https://www.KPMG.com/au/en'), 'kpmg.com');

const idx = buildDomainIndex(
  [
    { id: 'bdo', name: 'BDO', website: 'https://www.bdo.com.au', email_domains: 'bdo.global' },
    { id: 'kpmg', name: 'KPMG', website: 'kpmg.com' },
    { id: 'li', name: 'Someone with a LinkedIn website', website: 'https://linkedin.com/company/x' },
    { id: 'a1', name: 'Acme One', email_domains: 'acme.com' },
    { id: 'a2', name: 'Acme Two', email_domains: 'acme.com' },
  ],
  [{ company_id: 'bdo', email: 'jordan@bdo.com.au' }, { company_id: 'kpmg', email: 'someone@gmail.com' }]
);
eq('a subdomain finds its company', companiesForDomain('au.kpmg.com', idx), ['kpmg']);
eq('a LinkedIn website does not claim all of LinkedIn', companiesForDomain('linkedin.com', idx), []);
eq('a contact on Gmail does not make Gmail a company', companiesForDomain('gmail.com', idx), []);

const v1 = judgeMeeting(['marrs@polynize.io', 'Amit@au.KPMG.com', 'friend@gmail.com', 'fred@fireflies.ai', 'x@stranger.io'], idx);
eq('a CRM meeting', v1.kind, 'crm');
eq('the KPMG person is filed under KPMG', [...v1.byCompany], [['kpmg', ['amit@au.kpmg.com']]]);
eq('our own people are ours', v1.internal, ['marrs@polynize.io']);
eq('a stranger is counted by domain only', v1.notInCrm, ['stranger.io']);
ok('Gmail is left out completely', !JSON.stringify(v1).includes('gmail'));
ok('the note-taker robot is not a person', !JSON.stringify(v1).includes('fireflies'));

const v2 = judgeMeeting(['shourov@polynize.com', 'ceo@stranger.io', 'mum@icloud.com'], idx);
eq('nobody from a CRM company: not a CRM meeting', v2.kind, 'not_in_crm');
eq('nothing is filed', v2.byCompany.size, 0);

const v3 = judgeMeeting(['marrs@polynize.io', 'kristin@polynize.ai', 'me@gmail.com'], idx);
eq('our own sync plus a personal address is internal, and never mentioned', v3.kind, 'internal');

const v4 = judgeMeeting(['marrs@polynize.io', 'pat@acme.com'], idx);
eq('a domain on two companies is a question, not a guess', v4.ambiguous, [{ domain: 'acme.com', companyIds: ['a1', 'a2'] }]);
eq('and nothing is filed for it', v4.byCompany.size, 0);

/* ---------------- private things kept out */

const dirty = 'Card 4111 1111 1111 1111, BSB 062-000 12345678, IBAN GB29NWBK60161331926819, password: hunter2';
const scrubbed = scrub(dirty);
ok('card numbers go', !scrubbed.includes('4111'));
ok('bank details go', !scrubbed.includes('12345678') && !scrubbed.includes('GB29'));
ok('passwords go', !scrubbed.includes('hunter2'));
ok('ordinary numbers stay', scrub('A 12 month pilot for 250 users') === 'A 12 month pilot for 250 users');
ok('no em dash survives cleaning', !clean('Good meeting — they want a pilot').includes('—'));

/* ---------------- reading a meeting: the model's answer is checked, not trusted */

const meeting: MeetingInput = {
  firefliesId: 'ff1',
  title: 'KPMG bid diagnostic',
  date: '2026-11-30',
  url: 'https://app.fireflies.ai/view/ff1',
  polynize: ['Shourov'],
  companies: [
    {
      id: 'kpmg',
      name: 'KPMG',
      people: [{ email: 'amit@au.kpmg.com', displayName: 'Amit Rao' }, { email: 'jo@kpmg.com', known: 'Jo Smith' }],
      openDeals: [{ id: 'd1', name: 'KPMG pilot', stage: 'discovery' }],
      openActions: [],
    },
  ],
  wantToMeet: [],
};
const raw = parseJsonObject('Here you go:\n```json\n{"activity":"Shourov met Amit (KPMG): bid diagnostic.","summary":["They want a pilot."],"next_steps":[{"company_id":"kpmg","task":"Send the scope","owner":"Shourov","due":"2026-12-05","whose":"polynize"},{"company_id":"elsewhere","task":"Book a demo","owner":"Julian","due":"next week","whose":"polynize"}],"people":[{"company_id":"kpmg","email":"amit@au.kpmg.com","first_name":"Amit","last_name":"Rao","title":"Head of Bids"},{"company_id":"kpmg","email":"invented@kpmg.com","first_name":"Ghost"},{"company_id":"kpmg","email":"jo@kpmg.com","first_name":"Jo"}],"stage_ideas":[{"deal_id":"d1","to":"proposal","why":"They asked for a proposal."},{"deal_id":"nope","to":"won","why":"x"}],"compliance":["They asked us to hold client bid documents."],"connections":[],"unsure":[]}\n```');
ok('JSON is found inside a code fence', raw !== null);
const r = validate(raw ?? {}, meeting);
eq('a next step keeps its owner and date', [r.nextSteps[0].owner, r.nextSteps[0].due], ['shourov@polynize.io', '2026-12-05']);
eq('an unknown company falls back to the meeting company', r.nextSteps[1].companyId, 'kpmg');
eq('an owner off the team is no owner', r.nextSteps[1].owner, null);
eq('"next week" is not a date', r.nextSteps[1].due, null);
eq('only real, new attendees become contacts', r.people.map((p) => p.email), ['amit@au.kpmg.com']);
eq('a stage idea must be an open deal she was shown', r.stageIdeas.map((s) => s.dealId), ['d1']);
eq('compliance flags come through for Conrad', r.compliance.length, 1);
const m2: MeetingInput = {
  ...meeting,
  overview: 'Tony will see a demo. Global Access presented their model.',
  companies: [{ id: 'gaa', name: 'Global Access Advisors', people: [{ email: 'paul@gaa.com' }, { email: 'tony@gaa.com' }, { email: 'sam.lee@gaa.com' }, { email: 'stevens@gaa.com' }], openDeals: [], openActions: [] }],
  crmCompanies: ['Global Access Advisors', 'KPMG'],
  wantToMeet: [{ name: 'Gary Wingrove', company: 'KPMG' }],
};
const r2 = validate(
  {
    people: [{ company_id: 'gaa', email: 'paul@gaa.com', first_name: 'Paul' }, { company_id: 'gaa', email: 'tony@gaa.com', first_name: 'Tony', last_name: 'Stevens' }],
    connections: ['Scan AI was mentioned as an adjacency.', 'They know Gary Wingrove at KPMG.'],
  },
  m2
);
eq('a name built from an email address is not kept', r2.people.some((p) => p.firstName === 'Paul'), false);
eq('a name said in the meeting is kept, a guessed surname is not', r2.people.find((p) => p.email === 'tony@gaa.com'), { companyId: 'gaa', email: 'tony@gaa.com', firstName: 'Tony' });
eq('a first.last address gives a name', r2.people.find((p) => p.email === 'sam.lee@gaa.com')?.lastName, 'Lee');
ok('people Pam could not name are listed, not added', r2.unsure.some((u) => u.includes('paul@gaa.com') && u.includes('stevens@gaa.com')));
eq('a connection must name a want-to-meet person or a CRM company', r2.connections, ['They know Gary Wingrove at KPMG.']);
eq('first names map to the team', [ownerEmail('AJ'), ownerEmail('kristin@polynize.io'), ownerEmail('Conrad')], ['aj@polynize.io', 'kristin@polynize.io', null]);

/* ---------------- opportunities: sources must be real */

const rin: ResearchInput = { date: '2026-12-01', companies: [{ id: 'kpmg', name: 'KPMG', owner: 'shourov@polynize.io', openDeals: [], people: [] }], wantToMeet: [], hints: [], prior: [] };
const opps = validateOpportunities(
  { opportunities: [{ owner: 'Nobody', action: 'Ask Steve for a route to Gary.', why: 'Steve worked with Gary.', company_id: 'kpmg', source_url: 'https://made-up.example' }, { owner: 'AJ', action: '', why: 'empty' }] },
  rin,
  new Set(['https://real.example'])
);
eq('an empty opportunity is dropped', opps.length, 1);
eq('an unknown owner becomes the account lead', opps[0].owner, 'shourov@polynize.io');
eq('a source she never saw is not shown', opps[0].sourceUrl, undefined);

/* ---------------- who may receive it */

eq('the four, and only the four', [...LEADERSHIP], ['shourov@polynize.io', 'aj@polynize.io', 'kristin@polynize.io', 'marrs@polynize.io']);
eq('a dry run goes to Marrs only', recipientsFor('leadership', true), ['marrs@polynize.io']);
eq('the first two weeks go to Marrs only', recipientsFor('marrs', false), ['marrs@polynize.io']);
eq('then the leadership team', recipientsFor('leadership', false).length, 4);
ok('a client can never be added', !allowedRecipient('amit@au.kpmg.com') && !allowedRecipient('julian@polynize.io'));
ok('a read meeting is kept as a fingerprint only', /^[0-9a-f]{64}$/.test(fingerprint('ff1')) && !fingerprint('ff1').includes('ff1'));

/* ---------------- Melbourne time */

eq('daylight saving: 20:30 UTC is 7:30 in Melbourne', melbourneParts(new Date('2026-11-30T20:30:00Z')), { date: '2026-12-01', hour: 7, weekday: 2 });
ok('so the Tuesday run happens then', isRunHour(new Date('2026-11-30T20:30:00Z')));
ok('and not on the 21:30 wake-up', !isRunHour(new Date('2026-11-30T21:30:00Z')));
ok('winter: 21:30 UTC is 7:30', isRunHour(new Date('2026-06-15T21:30:00Z')));
ok('no run on a Saturday', !isRunHour(new Date('2026-12-04T20:30:00Z')));
eq('the start of the Melbourne day', startOfMelbourneDay(new Date('2026-11-30T20:30:00Z')).toISOString(), '2026-11-30T13:00:00.000Z');

/* ---------------- the CRM side of the day */

const crm = {
  companies: [
    { id: 'kpmg', name: 'KPMG', status: 'engaged', owner: 'shourov@polynize.io', created_at: '2026-10-01T00:00:00Z' },
    { id: 'bdo', name: 'BDO', status: 'engaged', owner: 'marrs@polynize.io', created_at: '2026-10-01T00:00:00Z' },
  ],
  contacts: [{ id: 'g', company_id: 'kpmg', first_name: 'Gary', last_name: 'Wingrove', want_to_meet: 'yes', created_at: '2026-10-01T00:00:00Z' }],
  deals: [
    { id: 'd1', company_id: 'kpmg', name: 'KPMG pilot', stage: 'discovery', owner: 'shourov@polynize.io', updated_at: '2026-11-01T00:00:00Z', created_at: '2026-10-01T00:00:00Z' },
    { id: 'd2', company_id: 'bdo', name: 'BDO rollout', stage: 'proposal', owner: 'marrs@polynize.io', updated_at: '2026-11-25T00:00:00Z', created_at: '2026-10-01T00:00:00Z' },
    { id: 'd3', company_id: 'bdo', name: 'Old one', stage: 'lost', updated_at: '2026-01-01T00:00:00Z', created_at: '2026-01-01T00:00:00Z' },
  ],
  actions: [
    { id: 'x1', company_id: 'bdo', task: 'Send pricing', owner: 'marrs@polynize.io', due: '2026-11-28', status: 'todo' },
    { id: 'x2', company_id: 'bdo', task: 'Done already', due: '2026-11-20', status: 'done' },
    { id: 'x3', company_id: 'bdo', task: 'Later', due: '2026-12-09', status: 'todo' },
  ],
  meetings: [],
  events: [],
  notes: [],
} as unknown as CrmData;
eq('a deal untouched for 30 days is stalled', stalledDeals(crm, '2026-12-01', new Set()).map((s) => [s.dealName, s.days]), [['KPMG pilot', 30]]);
eq('unless the company was met today', stalledDeals(crm, '2026-12-01', new Set(['kpmg'])).length, 0);
eq('closed deals never stall', stalledDeals(crm, '2026-12-01', new Set()).some((s) => s.dealName === 'Old one'), false);
eq('overdue actions, not done ones or future ones', dueActions(crm, '2026-12-01').map((a) => [a.task, a.overdueDays]), [['Send pricing', 3]]);
const links = teamConnections(crm, [{ meeting: { id: 'm', title: 't', attendees: [] }, verdict: judgeMeeting(['kristin@polynize.io', 'a@kpmg.com'], idx), date: '2026-11-30' }]);
ok('a team member meeting someone else\'s account is a connection', links.some((l) => l.includes('Kristin met KPMG; Shourov leads the account')));
ok('so is a want-to-meet person at a company just met', links.some((l) => l.includes('Gary Wingrove at KPMG is on the want-to-meet list')));

/* ---------------- the email, in Shourov's shape */

eq('a calendar date, never shifted', shortDate('2026-12-01'), 'Tue 1 Dec');
eq('subject', subjectFor({ date: '2026-12-01', dry: false }), 'BD digest, Tue 1 Dec');
eq('dry run subject', subjectFor({ date: '2026-12-01', dry: true }), '[Dry run] BD digest, Tue 1 Dec');
eq('the not-in-CRM line', notInCrmLine({ domain: 'abc.com', count: 2 }), '2 meetings with people from abc.com, not in the CRM');

/* ---------------- a company not in the CRM yet (Marrs, 2026-12-02) */

eq('the add link carries every domain of the group', addToCrmUrl('https://pam.polynize.ai', { domain: 'halo-lab.com and halo-lab.team', domains: ['halo-lab.com', 'halo-lab.team'] }), 'https://pam.polynize.ai/console/crm?add=halo-lab.com%2Chalo-lab.team');
eq('an old line without the list still links', addToCrmUrl('https://pam.polynize.ai', { domain: 'abc.com' }), 'https://pam.polynize.ai/console/crm?add=abc.com');
eq('the link fills in business domains only', domainsToAdd('globalaccessadvisors.com,gmail.com,polynize.io,fireflies.ai'), ['globalaccessadvisors.com']);
eq('a hand-edited link cannot smuggle anything in', domainsToAdd('<script>x</script>,a.com,b.com,c.com,d.com'), ['a.com', 'b.com', 'c.com']);
eq('nothing in, nothing filled', domainsToAdd(undefined), []);
eq('every morning looks back two weeks', LOOK_BACK_DAYS, 14);

const digest: DigestInput = {
  date: '2026-12-01',
  dry: true,
  origin: 'https://pam.polynize.ai',
  imageOrigin: 'https://polynize.ai',
  meetingsRead: 3,
  meetingsMatched: 1,
  activity: [{ line: 'Shourov met Amit (KPMG, Head of Bids): co-branded bid diagnostic.', companyId: 'kpmg', companyName: 'KPMG', url: 'https://app.fireflies.ai/view/ff1' }],
  newActions: [{ owner: 'shourov@polynize.io', task: 'Send the scope', due: '2026-12-05', companyId: 'kpmg', companyName: 'KPMG', whose: 'polynize' }],
  dueActions: [{ owner: 'marrs@polynize.io', task: 'Send pricing', due: '2026-11-28', companyId: 'bdo', companyName: 'BDO', overdueDays: 3 }],
  opportunities: [{ owner: 'shourov@polynize.io', action: 'Ask Steve Chase for a route to Gary Wingrove (KPMG).', why: 'Steve worked with Gary at Deloitte.', companyId: 'kpmg', companyName: 'KPMG' }],
  stalled: [],
  conrad: [{ companyId: 'kpmg', companyName: 'KPMG', flag: 'They asked us to hold client bid documents.' }],
  connections: [],
  unsure: [],
  notInCrm: [{ domain: 'abc.com', count: 2 }],
  stageIdeas: [],
  changes: [{ kind: 'action', companyId: 'kpmg', companyName: 'KPMG', text: 'Send the scope, due 2026-12-05', status: 'would' }],
};
const mail = renderDigest(digest);
const order = ['ACTIVITY', 'ACTIONS', 'OPPORTUNITIES'].map((h) => mail.text.indexOf(h));
ok('Activity, Actions, Opportunities, in that order', order.every((i, k) => i >= 0 && (k === 0 || i > order[k - 1])));
ok('an action reads "Owner: task, when"', mail.text.includes('- Shourov: Send the scope, Sat 5 Dec'));
ok('an overdue action says so', mail.text.includes('- Marrs: Send pricing, overdue 3 days (BDO)'));
ok('an opportunity reads "Owner: action." then why', mail.text.includes('- Shourov: Ask Steve Chase for a route to Gary Wingrove (KPMG).\n  Steve worked with Gary at Deloitte.'));
ok('the dry run says nothing was written', mail.text.includes('DRY RUN') && mail.html.includes('Dry run.'));
ok('Conrad gets his section', mail.text.includes('FOR CONRAD'));
ok('the not-in-CRM line is in', mail.text.includes('2 meetings with people from abc.com, not in the CRM'));
ok('each not-in-CRM line has its Add to the CRM link', mail.html.includes('/console/crm?add=abc.com') && mail.html.includes('Add to the CRM') && mail.text.includes('Add to the CRM: https://pam.polynize.ai/console/crm?add=abc.com'));
ok('and says what adding it does', mail.text.includes('within two weeks of the meeting'));
ok('company lines link to the record', mail.html.includes('https://pam.polynize.ai/console/crm/company/kpmg'));
ok('no em dash anywhere in the email', !mail.html.includes('—') && !mail.text.includes('—'));
const liveMail = renderDigest({ ...digest, dry: false });
ok('a live email has no dry run banner', !liveMail.html.includes('Dry run.'));
ok('the email asks for feedback to Marrs, in his words', liveMail.html.includes('If you need any feedback, please reply to Marrs with any changes.') && liveMail.text.includes('If you need any feedback, please reply to Marrs with any changes.'));
ok('no day-14 reminder any more', !liveMail.text.includes('Two weeks in'));


/* ---------------- Pam on OpenAI (D129 amended 3 December 2026) */
{
  type Body = { model: string; store: boolean; input: { role?: string; content?: string; type?: string; call_id?: string }[]; tools: { type: string; name?: string }[]; text?: { format?: { type?: string } }; max_output_tokens?: number };
  const body = toResponsesBody(
    {
      max_tokens: 6000,
      response_format: { type: 'json_object' },
      tool_choice: 'auto',
      tools: [{ type: 'function', function: { name: 'search_web', description: 'Search', parameters: { type: 'object', properties: { question: { type: 'string' } } } } }],
      messages: [
        { role: 'system', content: 'rules' },
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'search_web', arguments: '{"question":"x"}' } }] },
        { role: 'tool', tool_call_id: 'c1', content: '{"findings":"y"}' },
      ],
    },
    'gpt-6.2-sol',
  ) as unknown as Body;
  ok('OpenAI: the model is the one given', body.model === 'gpt-6.2-sol');
  ok('OpenAI: nothing stored on their side', body.store === false);
  ok('OpenAI: the system prompt goes as developer', body.input[0].role === 'developer' && body.input[0].content === 'rules');
  ok('OpenAI: a tool call and its answer keep their id', body.input[2].type === 'function_call' && body.input[2].call_id === 'c1' && body.input[3].type === 'function_call_output' && body.input[3].call_id === 'c1');
  ok('OpenAI: tools are flattened', body.tools[0].type === 'function' && body.tools[0].name === 'search_web');
  ok('OpenAI: JSON answers stay JSON', body.text?.format?.type === 'json_object');
  ok('OpenAI: room for thinking on top of the answer', body.max_output_tokens === 10000);
  const web = toResponsesBody({ messages: [{ role: 'user', content: 'q' }] }, 'm', { web: true }) as unknown as Body;
  ok('OpenAI: web search is OpenAI\'s own tool, no Exa', web.tools.length === 1 && web.tools[0].type === 'web_search' && !JSON.stringify(web).includes('exa'));
  const back = fromResponses({
    output: [
      { type: 'reasoning' },
      { type: 'message', content: [{ type: 'output_text', text: 'Found it.', annotations: [{ type: 'url_citation', url: 'https://example.com', title: 'Example' }] }] },
      { type: 'function_call', call_id: 'c2', name: 'save_fact', arguments: '{}' },
    ],
  });
  const msg = back.choices?.[0]?.message;
  ok('OpenAI: the answer text comes back', msg?.content === 'Found it.');
  ok('OpenAI: tool calls come back in the chat shape', msg?.tool_calls?.[0]?.id === 'c2' && msg?.tool_calls?.[0]?.function.name === 'save_fact');
  ok('OpenAI: sources come back', msg?.annotations?.[0]?.url_citation?.url === 'https://example.com');
  ok('OpenAI: an error is passed on', fromResponses({ error: { message: 'bad' } }).error?.message === 'bad');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
