/**
 * PAM'S DAILY UPDATE, ON THE SCHEDULE (D129).
 *
 * Vercel's scheduler only speaks UTC and Melbourne moves between UTC+10 and UTC+11, so vercel.json wakes
 * this twice each weekday morning (20:30 and 21:30 UTC) and it runs only on the wake-up that lands at
 * 7am in Melbourne, Monday to Friday, once a day. It does nothing at all unless Marrs has switched Pam's
 * daily update on in the console.
 *
 * AUTH. As with every cron here: refuses to run when CRON_SECRET is missing rather than defaulting to
 * open, and compares the secret in constant time.
 */
import { timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { isRunHour, runDaily, startOfMelbourneDay } from '@/lib/crm/daily/run';
import { getSettings, liveRunSince } from '@/lib/crm/daily/store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// Up to fifteen meetings read by the model, a few web searches, the CRM writes and one email.
export const maxDuration = 300;

function authorised(req: NextRequest): boolean {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) return false;
  const header = req.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (token.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(token), Buffer.from(expected));
  } catch {
    return false;
  }
}

export async function GET(req: NextRequest) {
  if (!authorised(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const now = new Date();
  if (!isRunHour(now)) return NextResponse.json({ ok: true, skipped: 'not 7am on a weekday in Melbourne' });
  const settings = await getSettings();
  if (settings.mode !== 'live') {
    console.log('[cron.pam-daily] skipped: switched off');
    return NextResponse.json({ ok: true, skipped: 'switched off' });
  }
  if (await liveRunSince(startOfMelbourneDay(now).toISOString())) {
    return NextResponse.json({ ok: true, skipped: 'already ran today' });
  }

  const r = await runDaily({ dry: false, trigger: 'schedule', now });
  // Logged as well as returned, because nobody reads a cron's response body.
  console.log(`[cron.pam-daily] read=${r.meetingsRead} matched=${r.meetingsMatched} changes=${r.changes.length} email=${r.email.status}`);
  return NextResponse.json({ ok: true, runId: r.runId, read: r.meetingsRead, matched: r.meetingsMatched, changes: r.changes.length, email: r.email.status });
}
