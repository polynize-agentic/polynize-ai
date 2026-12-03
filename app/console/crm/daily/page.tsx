import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/console-auth';
import { isOperator } from '@/lib/marketing/streams';
import { pamService } from '@/lib/crm/pam';
import { DailyNotReady, getSettings, listRuns, type PamSettings, type RunRow } from '@/lib/crm/daily/store';
import { DailyPanel } from '../_ui/DailyPanel';
import s from '../crm.module.css';

export const dynamic = 'force-dynamic';

/**
 * PAM'S DAILY UPDATE (D129): Marrs's switch, his test buttons and the run log. Marrs only; the team
 * sees the email, not this page.
 */
export default async function DailyPage() {
  const user = await getCurrentUser();
  if (!isOperator(user?.email)) redirect('/console/crm');
  let settings: PamSettings | null = null;
  let runs: RunRow[] = [];
  try {
    [settings, runs] = await Promise.all([getSettings(), listRuns(20)]);
  } catch (err) {
    if (!(err instanceof DailyNotReady)) throw err;
  }
  return (
    <>
      <div className={s.head}>
        <div>
          <h1 className={s.h1}>Daily update</h1>
          <p className={s.sub}>
            Each weekday at 7:30am Melbourne time, Pam reads the meetings with people from CRM companies, adds what she learned to the CRM and emails the leadership update.
          </p>
        </div>
      </div>
      {settings === null ? (
        <div className={s.notReady}>
          <h2 className={s.panelTitle}>Pam&apos;s daily update needs its tables</h2>
          <p className={s.sub}>
            One step in Supabase: paste the contents of <code>supabase/migrations/0019_pam_daily.sql</code> into the SQL editor and run it.
          </p>
        </div>
      ) : (
        <DailyPanel initialSettings={settings} initialRuns={runs} ai={pamService()} />
      )}
    </>
  );
}
