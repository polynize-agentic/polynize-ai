/**
 * PAM'S DAILY RUN: HER OWN RECORDS (D129). Server only.
 *
 * Settings (on or off, who gets the email), the run log, the meetings she has already read, and the
 * research she has saved to build on. None of it is CRM data; the CRM writes are in run.ts.
 */
import { createHash } from 'node:crypto';
import { supabaseService } from '../../supabase';

export type Audience = 'marrs' | 'leadership';
export type PamSettings = { mode: 'off' | 'live'; audience: Audience; live_since: string | null };

/**
 * WHO MAY EVER RECEIVE THE EMAIL. Marrs's brief: "Polynize internal only. Never email anyone outside
 * those four addresses." The list is in the code, so no setting, mistake or model output can add a
 * fifth: every send is checked against it.
 */
export const LEADERSHIP = ['shourov@polynize.io', 'aj@polynize.io', 'kristin@polynize.io', 'marrs@polynize.io'] as const;
export const OPERATOR = 'marrs@polynize.io';

export function recipientsFor(audience: Audience, dry: boolean): string[] {
  return dry || audience === 'marrs' ? [OPERATOR] : [...LEADERSHIP];
}

export function allowedRecipient(email: string): boolean {
  return (LEADERSHIP as readonly string[]).includes(email.trim().toLowerCase());
}

function missing(error: { code?: string; message?: string } | null): boolean {
  return !!error && (error.code === '42P01' || error.code === 'PGRST205' || error.code === '42703' || /does not exist|could not find/i.test(error.message ?? ''));
}

export class DailyNotReady extends Error {
  constructor() {
    super("Pam's daily update needs its tables: run supabase/migrations/0019_pam_daily.sql in Supabase.");
  }
}

export async function getSettings(): Promise<PamSettings> {
  const { data, error } = await supabaseService().from('pam_settings').select('*').eq('id', 1).limit(1);
  if (missing(error)) throw new DailyNotReady();
  if (error) throw new Error(`[pam-daily] settings read failed: ${error.message}`);
  const r = (data?.[0] ?? {}) as Partial<PamSettings>;
  return {
    mode: r.mode === 'live' ? 'live' : 'off',
    audience: r.audience === 'leadership' ? 'leadership' : 'marrs',
    live_since: r.live_since ?? null,
  };
}

export async function saveSettings(patch: Partial<PamSettings>, by: string): Promise<PamSettings> {
  const prior = await getSettings();
  const next: Record<string, unknown> = { id: 1, updated_by: by, updated_at: new Date().toISOString() };
  if (patch.mode) {
    next.mode = patch.mode;
    if (patch.mode === 'live' && prior.mode !== 'live') next.live_since = new Date().toISOString();
  }
  if (patch.audience) next.audience = patch.audience;
  const { error } = await supabaseService().from('pam_settings').upsert(next);
  if (error) throw new Error(`[pam-daily] settings write failed: ${error.message}`);
  return getSettings();
}

/* ------------------------------------------------------------------ the run log */

export type RunRow = {
  id: string;
  started_at: string;
  finished_at: string | null;
  dry: boolean;
  trigger: string;
  window_from: string | null;
  window_to: string | null;
  meetings_read: number;
  meetings_matched: number;
  meetings_not_in_crm: number;
  changes: unknown;
  email_to: string[] | null;
  email_status: string | null;
  error: string | null;
};

export async function startRun(r: { dry: boolean; trigger: string; window_from: string; window_to: string }): Promise<string> {
  const { data, error } = await supabaseService().from('pam_runs').insert(r).select('id').limit(1);
  if (missing(error)) throw new DailyNotReady();
  if (error) throw new Error(`[pam-daily] run log write failed: ${error.message}`);
  return String(data?.[0]?.id);
}

export async function finishRun(id: string, patch: Record<string, unknown>): Promise<void> {
  const { error } = await supabaseService()
    .from('pam_runs')
    .update({ ...patch, finished_at: new Date().toISOString() })
    .eq('id', id);
  if (error) console.error('[pam-daily] run log update failed:', error.message);
}

export async function listRuns(limit = 20): Promise<RunRow[]> {
  const { data, error } = await supabaseService()
    .from('pam_runs')
    .select('id, started_at, finished_at, dry, trigger, window_from, window_to, meetings_read, meetings_matched, meetings_not_in_crm, changes, email_to, email_status, error')
    .order('started_at', { ascending: false })
    .limit(limit);
  if (missing(error)) throw new DailyNotReady();
  if (error) throw new Error(`[pam-daily] run log read failed: ${error.message}`);
  return (data ?? []) as RunRow[];
}

export async function getRunHtml(id: string): Promise<string | null> {
  const { data } = await supabaseService().from('pam_runs').select('digest_html').eq('id', id).limit(1);
  return (data?.[0]?.digest_html as string | undefined) ?? null;
}

/** Whether a live run already started today in Melbourne, so the second scheduled wake-up does nothing. */
export async function liveRunSince(iso: string): Promise<boolean> {
  const { data } = await supabaseService().from('pam_runs').select('id').eq('dry', false).gte('started_at', iso).limit(1);
  return !!data?.length;
}

/* ------------------------------------------------------------------ meetings already read */

/**
 * AN UNREADABLE FINGERPRINT, NOT THE MEETING. Marrs: meetings outside the CRM are "never saved,
 * summarised or named." To avoid reading one twice, only a one-way fingerprint of its Fireflies id is
 * kept: no title, no people, nothing that could be turned back into the meeting.
 */
export function fingerprint(firefliesId: string): string {
  return createHash('sha256').update(`pam-daily:${firefliesId}`).digest('hex');
}

/**
 * The meetings she has met before, and whether each was written up (true) or only counted as not in
 * the CRM (false). A written-up meeting is never read again. A counted one is looked at again each
 * morning it is still inside the look-back, in case someone has since added its company to the CRM
 * (Marrs, 2026-12-02: a company is not always in the CRM before the team speaks to them).
 */
export async function seenSet(fingerprints: string[]): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  for (let i = 0; i < fingerprints.length; i += 200) {
    const { data, error } = await supabaseService().from('pam_seen').select('fingerprint, matched').in('fingerprint', fingerprints.slice(i, i + 200));
    if (error) throw new Error(`[pam-daily] read-meetings check failed: ${error.message}`);
    for (const r of data ?? []) out.set(String(r.fingerprint), r.matched === true);
  }
  return out;
}

/** A counted meeting that is later written up has its row turned to written up, by the run that did it. */
export async function markSeen(rows: { fingerprint: string; matched: boolean; run_id: string }[]): Promise<void> {
  if (!rows.length) return;
  const { error } = await supabaseService().from('pam_seen').upsert(rows, { onConflict: 'fingerprint' });
  if (error) console.error('[pam-daily] marking meetings read failed:', error.message);
}

/* ------------------------------------------------------------------ research she builds on */

export type Insight = { id?: string; company_id: string | null; subject: string | null; fact: string; source_url: string | null; source_title: string | null; found_at?: string };

export async function insightsFor(companyIds: string[], limit = 60): Promise<Insight[]> {
  if (!companyIds.length) return [];
  const { data, error } = await supabaseService()
    .from('pam_insights')
    .select('id, company_id, subject, fact, source_url, source_title, found_at')
    .in('company_id', companyIds)
    .order('found_at', { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []) as Insight[];
}

export async function saveInsights(rows: (Insight & { run_id: string })[]): Promise<void> {
  if (!rows.length) return;
  const { error } = await supabaseService().from('pam_insights').insert(rows);
  if (error) console.error('[pam-daily] saving research failed:', error.message);
}
