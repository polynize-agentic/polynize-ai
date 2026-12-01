/**
 * PAM'S DAILY UPDATE, FROM THE CONSOLE (D129). Marrs only, here and in the middleware.
 *
 * GET              the settings and the run log
 * GET ?run=<id>    one run's email, as it was sent
 * POST { action }  'test' sends the one-line test email to Marrs; 'dry' runs the last two weeks with no
 *                  CRM writes and emails Marrs; 'settings' switches the update on or off and chooses
 *                  who receives it.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { crmUser } from '@/lib/crm/guard';
import { isOperator } from '@/lib/marketing/streams';
import { runDaily, sendTestEmail } from '@/lib/crm/daily/run';
import { DailyNotReady, getRunHtml, getSettings, listRuns, saveSettings } from '@/lib/crm/daily/store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

const UUID = /^[0-9a-f-]{36}$/i;

async function operator() {
  const user = await crmUser();
  return user && isOperator(user.email) ? user : null;
}

function failed(err: unknown) {
  if (err instanceof DailyNotReady) return NextResponse.json({ error: err.message, notReady: true }, { status: 503 });
  console.error('[pam-daily] console request failed:', err);
  return NextResponse.json({ error: err instanceof Error ? err.message : 'That did not work.' }, { status: 500 });
}

export async function GET(req: NextRequest) {
  if (!(await operator())) return NextResponse.json({ error: 'not available' }, { status: 403 });
  try {
    const run = new URL(req.url).searchParams.get('run') ?? '';
    if (run) {
      if (!UUID.test(run)) return NextResponse.json({ error: 'bad request' }, { status: 400 });
      const html = await getRunHtml(run);
      return html
        ? new NextResponse(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
        : NextResponse.json({ error: 'No email was kept for that run.' }, { status: 404 });
    }
    const [settings, runs] = await Promise.all([getSettings(), listRuns(20)]);
    return NextResponse.json({ settings, runs });
  } catch (err) {
    return failed(err);
  }
}

export async function POST(req: NextRequest) {
  const user = await operator();
  if (!user) return NextResponse.json({ error: 'not available' }, { status: 403 });
  const b = (await req.json().catch(() => null)) as { action?: string; mode?: string; audience?: string; days?: number } | null;
  try {
    if (b?.action === 'test') return NextResponse.json({ ok: true, status: await sendTestEmail() });
    if (b?.action === 'dry') {
      const r = await runDaily({ dry: true, trigger: 'manual', days: typeof b.days === 'number' ? b.days : 14 });
      return NextResponse.json({ ok: true, runId: r.runId, read: r.meetingsRead, matched: r.meetingsMatched, changes: r.changes, email: r.email });
    }
    if (b?.action === 'settings') {
      const mode = b.mode === 'live' || b.mode === 'off' ? b.mode : undefined;
      const audience = b.audience === 'marrs' || b.audience === 'leadership' ? b.audience : undefined;
      return NextResponse.json({ ok: true, settings: await saveSettings({ mode, audience }, user.email) });
    }
    return NextResponse.json({ error: 'bad request' }, { status: 400 });
  } catch (err) {
    return failed(err);
  }
}
