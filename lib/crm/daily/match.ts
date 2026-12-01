/**
 * WHICH MEETINGS PAM MAY TOUCH (D129). Pure: attendees in, a verdict out, and the tests hold it.
 *
 * Marrs: "Pam writes only for meetings that include someone from a company already in the CRM,
 * recognised by their email address. Any other meeting is never saved, summarised or named. It shows
 * up in the email as one line, for example '2 meetings with people from abc.com, not in the CRM', and
 * personal email addresses like Gmail are left out completely. New contacts are added only at companies
 * already in the CRM."
 *
 * So the only key is the email domain. A company's domains are what the team recorded in its "Email
 * domains" field, its website's address, and the work addresses of contacts already filed under it.
 * A domain that points at two companies is a question, not a guess: nothing is written, and the email
 * says so.
 */

export const INTERNAL_DOMAINS = ['polynize.io', 'polynize.com', 'polynize.ai'];

/** Personal mail. Left out completely: never matched, never counted, never named. */
export const PERSONAL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'outlook.com.au', 'hotmail.com', 'hotmail.co.uk', 'hotmail.com.au',
  'live.com', 'live.com.au', 'msn.com', 'yahoo.com', 'yahoo.com.au', 'yahoo.co.uk', 'yahoo.co.in', 'ymail.com',
  'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.net',
  'mail.com', 'zoho.com', 'fastmail.com', 'hey.com', 'qq.com', '163.com', '126.com', 'rediffmail.com',
  'bigpond.com', 'bigpond.net.au', 'optusnet.com.au', 'iinet.net.au', 'tpg.com.au', 'internode.on.net', 'ozemail.com.au',
]);

/** Not people: meeting robots and calendar rooms. */
const MACHINE_DOMAINS = ['fireflies.ai', 'calendar.google.com', 'resource.calendar.google.com', 'group.calendar.google.com', 'otter.ai', 'read.ai'];

/** Websites that are platforms, not companies: a LinkedIn page in the website field must not match all of LinkedIn. */
const PLATFORM_HOSTS = new Set(['linkedin.com', 'facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'wikipedia.org', 'youtube.com', 'medium.com', 'google.com', 'sites.google.com', 'github.com']);

export function domainOf(email: string): string {
  const at = email.lastIndexOf('@');
  return at === -1 ? '' : email.slice(at + 1).trim().toLowerCase().replace(/\.$/, '');
}

function under(domain: string, root: string): boolean {
  return domain === root || domain.endsWith(`.${root}`);
}

export function isInternalDomain(d: string): boolean {
  return INTERNAL_DOMAINS.some((r) => under(d, r));
}
export function isPersonalDomain(d: string): boolean {
  return PERSONAL_DOMAINS.has(d);
}
export function isMachineDomain(d: string): boolean {
  return MACHINE_DOMAINS.some((r) => under(d, r));
}

/** "BDO.com.au, @bdo.global; https://www.bdo.com" -> ['bdo.com.au', 'bdo.global', 'bdo.com'] */
export function parseDomains(text: string | null | undefined): string[] {
  if (!text) return [];
  const out = new Set<string>();
  for (const raw of text.split(/[\s,;]+/)) {
    const d = hostOf(raw);
    if (d && d.includes('.') && /^[a-z0-9.-]+$/.test(d)) out.add(d);
  }
  return [...out];
}

/**
 * THE "ADD TO THE CRM" LINK (D129, amended 2026-12-02). Marrs: a company is not always in the CRM before
 * the team speaks to them, so each not-in-CRM line in the email links to the CRM with its domains filled
 * in. Whatever arrives in that link is cut down to at most three business domains: never ours, never
 * Gmail and the like, never a calendar or note-taker address.
 */
export function domainsToAdd(raw: string | string[] | null | undefined): string[] {
  const text = Array.isArray(raw) ? raw.join(',') : (raw ?? '');
  return parseDomains(text.slice(0, 300))
    .filter((d) => !isInternalDomain(d) && !isPersonalDomain(d) && !isMachineDomain(d))
    .slice(0, 3);
}

/** The bare host of a website or a domain written loosely. */
export function hostOf(s: string | null | undefined): string {
  if (!s) return '';
  return s
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/^@/, '')
    .replace(/^www\./, '')
    .split(/[/?#:]/)[0]
    .replace(/\.$/, '');
}

export type CompanyLite = { id: string; name: string; website?: string | null; email_domains?: string | null };
export type ContactLite = { company_id: string; email?: string | null };

/** domain -> the companies it identifies. */
export type DomainIndex = Map<string, Set<string>>;

export function buildDomainIndex(companies: CompanyLite[], contacts: ContactLite[]): DomainIndex {
  const idx: DomainIndex = new Map();
  const add = (d: string, id: string) => {
    if (!d || isInternalDomain(d) || isPersonalDomain(d) || isMachineDomain(d)) return;
    const s = idx.get(d) ?? new Set<string>();
    s.add(id);
    idx.set(d, s);
  };
  for (const c of companies) {
    for (const d of parseDomains(c.email_domains)) add(d, c.id);
    const host = hostOf(c.website);
    if (host && !PLATFORM_HOSTS.has(host)) add(host, c.id);
  }
  for (const p of contacts) if (p.email) add(domainOf(p.email), p.company_id);
  return idx;
}

/** The companies a domain belongs to, trying au.kpmg.com, then kpmg.com, then nothing broader than two labels. */
export function companiesForDomain(domain: string, idx: DomainIndex): string[] {
  const parts = domain.split('.');
  for (let i = 0; i <= parts.length - 2; i += 1) {
    const hit = idx.get(parts.slice(i).join('.'));
    if (hit && hit.size) return [...hit];
  }
  return [];
}

export type MeetingVerdict = {
  /** Polynize people in the meeting, by address. */
  internal: string[];
  /** CRM company id -> the attendee addresses from that company. */
  byCompany: Map<string, string[]>;
  /** Domains recorded on more than one company: nothing is written for these people. */
  ambiguous: { domain: string; companyIds: string[] }[];
  /** Work domains of attendees whose company is not in the CRM. Counted, never named beyond the domain. */
  notInCrm: string[];
  kind: 'crm' | 'not_in_crm' | 'internal';
};

export function judgeMeeting(attendees: string[], idx: DomainIndex): MeetingVerdict {
  const internal: string[] = [];
  const byCompany = new Map<string, string[]>();
  const ambiguous = new Map<string, string[]>();
  const notInCrm = new Set<string>();
  for (const raw of attendees) {
    const email = raw.trim().toLowerCase();
    const d = domainOf(email);
    if (!d) continue;
    if (isInternalDomain(d)) {
      internal.push(email);
      continue;
    }
    if (isPersonalDomain(d) || isMachineDomain(d)) continue;
    const ids = companiesForDomain(d, idx);
    if (ids.length === 1) byCompany.set(ids[0], [...(byCompany.get(ids[0]) ?? []), email]);
    else if (ids.length > 1) ambiguous.set(d, ids);
    else notInCrm.add(d);
  }
  const kind = byCompany.size ? 'crm' : notInCrm.size || ambiguous.size ? 'not_in_crm' : 'internal';
  return {
    internal,
    byCompany,
    ambiguous: [...ambiguous].map(([domain, companyIds]) => ({ domain, companyIds })),
    notInCrm: [...notInCrm],
    kind,
  };
}

/* ------------------------------------------------------------------ keeping private things out */

/**
 * A last line of defence after the model has been told not to copy them: card numbers, bank account
 * and BSB numbers, IBANs, and anything labelled a password are blanked before a word is stored or sent.
 */
export function scrub(text: string): string {
  return text
    .replace(/\b(?:\d[ -]?){13,19}\b/g, '[number removed]')
    .replace(/\b\d{3}-?\d{3}\s+\d{6,10}\b/g, '[bank details removed]')
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, '[bank details removed]')
    .replace(/(pass(word|code)|pwd|pin)\s*[:=]\s*\S+/gi, '$1: [removed]');
}
