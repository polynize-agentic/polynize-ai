/**
 * PAM'S MORNING EMAIL (D129). Pure: the day's findings in, the subject, HTML and plain text out.
 *
 * Shourov's template, kept to the letter in its order and its line shapes:
 *   ACTIVITY       "Shourov met Amit (Planckpoint, ...): ..."
 *   ACTIONS        "Owner: task, when"
 *   OPPORTUNITIES  "Owner: action." then a sentence of why
 * Marrs: "make it look as pretty as possible so it's easier to read." So each section has its own colour
 * from the brand (coral for people, amber for the work between us, mint for what Pam found), the owner
 * leads every line in bold, and everything else she noticed sits underneath in "Worth a look", with the
 * list of what she changed in the CRM last, each line linking to the record.
 *
 * Built with tables and inline styles because that is what every mail client renders the same way.
 */
import { ownerName } from '../schema';
import type { Opportunity } from './research';

export type ChangeKind = 'meeting' | 'note' | 'action' | 'contact';
export type Change = {
  kind: ChangeKind;
  companyId: string;
  companyName: string;
  text: string;
  status: 'done' | 'would' | 'failed';
};

export type DigestInput = {
  date: string;
  dry: boolean;
  origin: string;
  imageOrigin: string;
  meetingsRead: number;
  meetingsMatched: number;
  activity: { line: string; companyId: string | null; companyName: string | null; url: string }[];
  newActions: { owner: string | null; task: string; due: string | null; companyId: string; companyName: string; whose: 'polynize' | 'customer' }[];
  dueActions: { owner: string | null; task: string; due: string; companyId: string; companyName: string; overdueDays: number }[];
  opportunities: (Opportunity & { companyName: string | null })[];
  stalled: { companyId: string; companyName: string; dealName: string; stage: string; days: number; owner: string | null }[];
  conrad: { companyId: string; companyName: string; flag: string }[];
  connections: string[];
  unsure: string[];
  /** One line per group of domains; `domains` feeds the "Add to the CRM" link. */
  notInCrm: { domain: string; count: number; domains?: string[] }[];
  stageIdeas: { companyId: string; companyName: string; dealName: string; from: string; to: string; why: string }[];
  changes: Change[];
  /** Day 14 of Marrs-only: remind him the audience switch is his to make. */
  audienceReminder: boolean;
  liveDays: number | null;
};

const C = {
  page: '#f4f2ee',
  card: '#ffffff',
  ink: '#16181d',
  soft: '#5d6470',
  faint: '#8b919b',
  line: '#e7e4de',
  dark: '#0a0a0f',
  mint: '#69fccb',
  mintInk: '#0c6b4d',
  coral: '#ff7a6b',
  coralInk: '#b4402f',
  amber: '#f0b86b',
  amberInk: '#8a5a12',
};

const DOT = ' &nbsp;&middot;&nbsp; ';
const FONT = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`;

export function esc(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 2026-12-01 -> "Tue 1 Dec". Read as a calendar date, never shifted by a time zone. */
export function shortDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso;
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DAYS[dow]} ${d} ${MONTHS[m - 1]}`;
}

export function subjectFor(input: Pick<DigestInput, 'date' | 'dry'>): string {
  return `${input.dry ? '[Dry run] ' : ''}BD digest, ${shortDate(input.date)}`;
}

function who(owner: string | null): string {
  return owner ? ownerName(owner) : 'Unassigned';
}

function companyLink(origin: string, id: string | null, name: string | null): string {
  if (!id || !name) return name ? esc(name) : '';
  return `<a href="${esc(`${origin}/console/crm/company/${id}`)}" style="color:${C.ink};text-decoration:underline;text-decoration-color:${C.line}">${esc(name)}</a>`;
}

function section(title: string, accent: string, accentInk: string, body: string): string {
  return `<tr><td style="padding:26px 32px 4px 32px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="background:${accent};width:4px;border-radius:2px">&nbsp;</td>
<td style="padding-left:10px;font:700 12px/1 ${FONT};letter-spacing:1.6px;color:${accentInk};text-transform:uppercase">${esc(title)}</td>
</tr></table>
</td></tr>
<tr><td style="padding:10px 32px 4px 32px">${body}</td></tr>`;
}

function item(html: string, sub?: string): string {
  return `<tr><td style="padding:0 0 12px 0;font:400 15px/1.55 ${FONT};color:${C.ink}">${html}${sub ? `<div style="font:400 14px/1.5 ${FONT};color:${C.soft};margin-top:2px">${sub}</div>` : ''}</td></tr>`;
}

function table(rows: string[]): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows.join('')}</table>`;
}

function empty(text: string): string {
  return table([item(`<span style="color:${C.faint}">${esc(text)}</span>`)]);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

const CHANGE_LABEL: Record<ChangeKind, string> = { meeting: 'Meeting linked', note: 'History note', action: 'Action', contact: 'New contact' };

export function notInCrmLine(n: { domain: string; count: number }): string {
  return `${plural(n.count, 'meeting')} with people from ${n.domain}, not in the CRM`;
}

/** Opens the CRM's "Add a company" form with the company's email domains already filled in. */
export function addToCrmUrl(origin: string, n: { domain: string; domains?: string[] }): string {
  const domains = n.domains?.length ? n.domains : n.domain.split(' and ');
  return `${origin}/console/crm?add=${encodeURIComponent(domains.join(','))}`;
}

/** Under the not-in-CRM lines: what to do about one that matters. */
export const NOT_IN_CRM_NOTE = 'A client, prospect or partner among them? Add it to the CRM within two weeks of the meeting and Pam writes the meeting up the next weekday morning.';

export function renderDigest(input: DigestInput): { subject: string; html: string; text: string } {
  const o = input.origin;
  const subject = subjectFor(input);
  const heading = `BD digest, ${shortDate(input.date)}`;
  const changesDone = input.changes.filter((c) => c.status !== 'failed').length;

  /* ---------------- the three sections, Shourov's shapes */

  const activity = input.activity.length
    ? table(
        input.activity.map((a) =>
          item(esc(a.line), [companyLink(o, a.companyId, a.companyName), `<a href="${esc(a.url)}" style="color:${C.soft}">Transcript</a>`].filter(Boolean).join(DOT))
        )
      )
    : empty('No meetings with CRM companies since the last update.');

  const actionRows: string[] = [];
  for (const a of input.newActions) {
    const when = a.due ? shortDate(a.due) : 'no date set';
    const lead = a.whose === 'customer' ? `${esc(a.companyName)} (their move)` : esc(who(a.owner));
    actionRows.push(item(`<b>${lead}:</b> ${esc(a.task)}, ${esc(when)}`, companyLink(o, a.companyId, a.companyName)));
  }
  for (const a of input.dueActions) {
    const when = a.overdueDays > 0 ? `<span style="color:${C.coralInk};font-weight:600">overdue ${plural(a.overdueDays, 'day')}</span>` : a.overdueDays === 0 ? '<b>due today</b>' : esc(shortDate(a.due));
    actionRows.push(item(`<b>${esc(who(a.owner))}:</b> ${esc(a.task)}, ${when}`, companyLink(o, a.companyId, a.companyName)));
  }
  const actions = actionRows.length ? table(actionRows) : empty('Nothing new, nothing due.');

  const opportunities = input.opportunities.length
    ? table(
        input.opportunities.map((p) =>
          item(
            `<b>${esc(who(p.owner))}:</b> ${esc(p.action)}`,
            [esc(p.why), p.sourceUrl ? `<a href="${esc(p.sourceUrl)}" style="color:${C.soft}">Source</a>` : '', p.companyId ? companyLink(o, p.companyId, p.companyName) : ''].filter(Boolean).join(DOT)
          )
        )
      )
    : empty('Nothing new worth chasing today.');

  /* ---------------- worth a look */

  const look: string[] = [];
  const lookGroup = (title: string, lines: string[], note?: string) => {
    if (!lines.length) return;
    look.push(`<tr><td style="padding:6px 0 6px 0;font:600 13px/1.4 ${FONT};color:${C.ink}">${esc(title)}</td></tr>`);
    for (const l of lines) look.push(`<tr><td style="padding:0 0 8px 12px;font:400 14px/1.5 ${FONT};color:${C.soft}">${l}</td></tr>`);
    if (note) look.push(`<tr><td style="padding:0 0 8px 12px;font:400 13px/1.5 ${FONT};color:${C.faint}">${esc(note)}</td></tr>`);
  };
  lookGroup(
    'Stalled deals (nothing for 14 days or more)',
    input.stalled.map((s) => `<b style="color:${C.ink}">${esc(who(s.owner))}:</b> ${companyLink(o, s.companyId, s.companyName)}, ${esc(s.dealName)} (${esc(s.stage)}), ${plural(s.days, 'day')} untouched`)
  );
  lookGroup(
    'For Conrad',
    input.conrad.map((f) => `${companyLink(o, f.companyId, f.companyName)}: ${esc(f.flag)}`)
  );
  lookGroup('Connections', input.connections.map(esc));
  lookGroup(
    'Stage changes to consider (not made, yours to approve)',
    input.stageIdeas.map((s) => `${companyLink(o, s.companyId, s.companyName)}, ${esc(s.dealName)}: ${esc(s.from)} to ${esc(s.to)}. ${esc(s.why)}`)
  );
  lookGroup('Pam is not sure', input.unsure.map(esc));
  lookGroup(
    'Not in the CRM',
    input.notInCrm.map((n) => `${esc(notInCrmLine(n))}${DOT}<a href="${esc(addToCrmUrl(o, n))}" style="color:${C.ink};font-weight:600">Add to the CRM</a>`),
    NOT_IN_CRM_NOTE
  );
  const worth = look.length ? table(look) : '';

  /* ---------------- what she changed */

  const changeRows = input.changes.map((c) => {
    const mark = c.status === 'failed' ? `<span style="color:${C.coralInk}">failed</span>` : c.status === 'would' ? `<span style="color:${C.amberInk}">would add</span>` : `<span style="color:${C.mintInk}">added</span>`;
    return `<tr><td style="padding:0 0 6px 0;font:400 13px/1.5 ${FONT};color:${C.soft}">${mark} &nbsp;${esc(CHANGE_LABEL[c.kind])}, ${companyLink(o, c.companyId, c.companyName)}: ${esc(c.text)}</td></tr>`;
  });
  const changes = changeRows.length ? table(changeRows) : empty(input.dry ? 'Pam would not change anything.' : 'Pam changed nothing in the CRM.');

  /* ---------------- banners */

  const banners: string[] = [];
  if (input.dry) {
    banners.push(
      `<tr><td style="padding:20px 32px 0 32px"><div style="background:#fff6e8;border:1px solid ${C.amber};border-radius:10px;padding:12px 14px;font:400 14px/1.5 ${FONT};color:${C.amberInk}"><b>Dry run.</b> Nothing has been written to the CRM and this went to Marrs only. The list at the bottom is what Pam would have added.</div></td></tr>`
    );
  }
  if (input.audienceReminder) {
    banners.push(
      `<tr><td style="padding:20px 32px 0 32px"><div style="background:#eefcf6;border:1px solid ${C.mint};border-radius:10px;padding:12px 14px;font:400 14px/1.5 ${FONT};color:${C.mintInk}"><b>Two weeks in.</b> This update has gone to you alone for ${plural(input.liveDays ?? 14, 'day')}. When you are happy with it, switch it to the leadership team in the console: <a href="${esc(`${o}/console/crm/daily`)}" style="color:${C.mintInk}">CRM, Daily update</a>.</div></td></tr>`
    );
  }

  const stats = `${plural(input.meetingsRead, 'meeting')} read, ${input.meetingsMatched} with CRM companies, ${plural(changesDone, input.dry ? 'change' : 'CRM update')}${input.dry ? ' Pam would make' : ''}`;

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.page}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;background:${C.card};border-radius:16px;overflow:hidden;border:1px solid ${C.line}">
<tr><td style="background:${C.dark};padding:22px 32px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="52" valign="middle"><img src="${esc(`${input.imageOrigin}/pam/assistant/pam.png`)}" width="44" height="46" alt="Pam" style="display:block;border:0"></td>
<td valign="middle" style="padding-left:12px">
<div style="font:700 20px/1.2 ${FONT};color:#ffffff">${esc(heading)}</div>
<div style="font:400 13px/1.4 ${FONT};color:${C.mint};margin-top:4px">${esc(stats)}</div>
</td></tr></table>
</td></tr>
${banners.join('\n')}
${section('Activity', C.coral, C.coralInk, activity)}
${section('Actions', C.amber, C.amberInk, actions)}
${section('Opportunities', C.mint, C.mintInk, opportunities)}
${worth ? section('Worth a look', C.line, C.soft, worth) : ''}
<tr><td style="padding:22px 32px 0 32px"><div style="border-top:1px solid ${C.line};height:1px;line-height:1px">&nbsp;</div></td></tr>
${section(input.dry ? 'What Pam would change in the CRM' : 'What Pam changed in the CRM', C.line, C.soft, changes)}
<tr><td style="padding:16px 32px 26px 32px;font:400 12px/1.5 ${FONT};color:${C.faint}">Pam reads Fireflies meetings that include someone from a company already in the CRM, matched by email address. She only adds to the CRM and never changes what a person has written. Stage and value changes are suggestions only. <a href="${esc(`${o}/console/crm/daily`)}" style="color:${C.faint}">Settings and run log</a></td></tr>
</table>
</td></tr></table>
</body></html>`;

  /* ---------------- plain text */

  const t: string[] = [heading, stats, ''];
  if (input.dry) t.push('DRY RUN: nothing has been written to the CRM and this went to Marrs only.', '');
  if (input.audienceReminder) t.push(`Two weeks in: switch this to the leadership team when you are happy, at ${o}/console/crm/daily`, '');
  t.push('ACTIVITY');
  if (input.activity.length) for (const a of input.activity) t.push(`- ${a.line}`);
  else t.push('- No meetings with CRM companies since the last update.');
  t.push('', 'ACTIONS');
  for (const a of input.newActions) t.push(`- ${a.whose === 'customer' ? `${a.companyName} (their move)` : who(a.owner)}: ${a.task}, ${a.due ? shortDate(a.due) : 'no date set'}`);
  for (const a of input.dueActions) t.push(`- ${who(a.owner)}: ${a.task}, ${a.overdueDays > 0 ? `overdue ${plural(a.overdueDays, 'day')}` : a.overdueDays === 0 ? 'due today' : shortDate(a.due)} (${a.companyName})`);
  if (!input.newActions.length && !input.dueActions.length) t.push('- Nothing new, nothing due.');
  t.push('', 'OPPORTUNITIES');
  if (input.opportunities.length) for (const p of input.opportunities) t.push(`- ${who(p.owner)}: ${p.action}`, `  ${p.why}`);
  else t.push('- Nothing new worth chasing today.');
  const tl = (title: string, lines: string[]) => {
    if (lines.length) t.push('', title.toUpperCase(), ...lines.map((l) => `- ${l}`));
  };
  tl('Stalled deals', input.stalled.map((s) => `${who(s.owner)}: ${s.companyName}, ${s.dealName} (${s.stage}), ${plural(s.days, 'day')} untouched`));
  tl('For Conrad', input.conrad.map((f) => `${f.companyName}: ${f.flag}`));
  tl('Connections', input.connections);
  tl('Stage changes to consider', input.stageIdeas.map((s) => `${s.companyName}, ${s.dealName}: ${s.from} to ${s.to}. ${s.why}`));
  tl('Pam is not sure', input.unsure);
  tl('Not in the CRM', input.notInCrm.map((n) => `${notInCrmLine(n)}. Add to the CRM: ${addToCrmUrl(o, n)}`));
  if (input.notInCrm.length) t.push(NOT_IN_CRM_NOTE);
  t.push('', input.dry ? 'WHAT PAM WOULD CHANGE IN THE CRM' : 'WHAT PAM CHANGED IN THE CRM');
  if (input.changes.length) for (const c of input.changes) t.push(`- ${c.status === 'failed' ? '[failed] ' : ''}${CHANGE_LABEL[c.kind]}, ${c.companyName}: ${c.text}`);
  else t.push('- Nothing.');
  t.push('', `Settings and run log: ${o}/console/crm/daily`);

  return { subject, html, text: t.join('\n') };
}
