'use client';

/**
 * PAM'S DAILY UPDATE, MARRS'S CONTROLS (D129). On or off, who receives it, the two test buttons from
 * the brief (does pam@polynize.ai send; a dry run of the last two weeks, the same look-back as a real
 * morning), and the log of every run.
 */
import { useState } from 'react';
import s from '../crm.module.css';

type Settings = { mode: 'off' | 'live'; audience: 'marrs' | 'leadership'; live_since: string | null };
type Run = {
  id: string;
  started_at: string;
  finished_at: string | null;
  dry: boolean;
  trigger: string;
  meetings_read: number | null;
  meetings_matched: number | null;
  meetings_not_in_crm: number | null;
  changes: unknown;
  email_status: string | null;
  error: string | null;
};
type Change = { kind: string; companyName: string; text: string; status: string };

const API = '/console/crm/api/pam-daily';
const KIND: Record<string, string> = { meeting: 'Meeting linked', note: 'History note', action: 'Action', contact: 'New contact' };

function when(iso: string): string {
  return new Date(iso).toLocaleString('en-AU', { timeZone: 'Australia/Melbourne', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

function changesOf(r: Run): Change[] {
  return Array.isArray(r.changes) ? (r.changes as Change[]) : [];
}

export function DailyPanel({ initialSettings, initialRuns }: { initialSettings: Settings; initialRuns: Run[] }) {
  const [settings, setSettings] = useState(initialSettings);
  const [runs, setRuns] = useState(initialRuns);
  const [busy, setBusy] = useState<'' | 'test' | 'dry' | 'settings'>('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [dryChanges, setDryChanges] = useState<Change[] | null>(null);

  async function post(body: Record<string, unknown>) {
    const res = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new Error(typeof json.error === 'string' ? json.error : 'That did not work.');
    return json;
  }

  async function refresh() {
    const res = await fetch(API, { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as { settings: Settings; runs: Run[] };
      setSettings(json.settings);
      setRuns(json.runs);
    }
  }

  async function act(kind: 'test' | 'dry' | 'settings', body: Record<string, unknown>, done: (json: Record<string, unknown>) => string) {
    setBusy(kind);
    setError('');
    setMessage('');
    try {
      const json = await post(body);
      setMessage(done(json));
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work.');
    } finally {
      setBusy('');
    }
  }

  const live = settings.mode === 'live';
  const lastDry = runs.find((r) => r.dry && r.finished_at && !r.error);

  return (
    <div className={s.dailyGrid}>
      <section className={s.panel}>
        <h2 className={s.panelTitle}>The update</h2>
        <div className={s.kv}>
          <span>Status</span>
          <strong>{live ? `On${settings.live_since ? ` since ${when(settings.live_since)}` : ''}` : 'Off'}</strong>
        </div>
        <div className={s.kv}>
          <span>Goes to</span>
          <strong>{settings.audience === 'marrs' ? 'Marrs only' : 'Shourov, AJ, Kristin and Marrs'}</strong>
        </div>
        <div className={s.dailyButtons}>
          <button
            type="button"
            className={live ? s.btnGhost : s.btn}
            disabled={!!busy}
            onClick={() => act('settings', { action: 'settings', mode: live ? 'off' : 'live' }, () => (live ? 'Switched off. No update tomorrow.' : 'Switched on. The first update comes at 7:30am on the next weekday.'))}
          >
            {live ? 'Switch off' : 'Switch on'}
          </button>
          <button
            type="button"
            className={s.btnGhost}
            disabled={!!busy}
            onClick={() =>
              act('settings', { action: 'settings', audience: settings.audience === 'marrs' ? 'leadership' : 'marrs' }, () =>
                settings.audience === 'marrs' ? 'It now goes to the leadership team.' : 'It now goes to you only.'
              )
            }
          >
            {settings.audience === 'marrs' ? 'Send to the leadership team' : 'Send to me only'}
          </button>
        </div>
        <p className={s.sub}>For the first two weeks it goes to you only. From day 14 the email reminds you to switch it to the team.</p>
      </section>

      <section className={s.panel}>
        <h2 className={s.panelTitle}>Try it</h2>
        <div className={s.dailyButtons}>
          <button
            type="button"
            className={s.btnGhost}
            disabled={!!busy}
            onClick={() => act('test', { action: 'test' }, (j) => `Test email: ${String(j.status ?? 'sent')}.`)}
          >
            {busy === 'test' ? 'Sending...' : 'Send a test email'}
          </button>
          <button
            type="button"
            className={s.btn}
            disabled={!!busy}
            onClick={() =>
              act('dry', { action: 'dry', days: 14 }, (j) => {
                setDryChanges(Array.isArray(j.changes) ? (j.changes as Change[]) : []);
                const email = j.email as { status?: string } | undefined;
                return `Dry run done: ${String(j.read ?? 0)} meetings read, ${String(j.matched ?? 0)} with CRM companies. Email ${email?.status ?? 'not sent'}.`;
              })
            }
          >
            {busy === 'dry' ? 'Pam is reading the last two weeks...' : 'Run a dry run (last two weeks)'}
          </button>
        </div>
        <p className={s.sub}>The dry run writes nothing to the CRM and emails you only. It takes a minute or two.</p>
        {message && <p className={s.note}>{message}</p>}
        {error && <p className={s.err}>{error}</p>}
        {dryChanges && (
          <div className={s.dailyChanges}>
            <div className={s.eyebrow}>What Pam would change</div>
            {dryChanges.length === 0 ? (
              <p className={s.sub}>Nothing.</p>
            ) : (
              <ul>
                {dryChanges.map((c, i) => (
                  <li key={i}>
                    <b>{KIND[c.kind] ?? c.kind}</b>, {c.companyName}: {c.text}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {lastDry && (
          <p className={s.sub}>
            <a className={s.listLink} href={`${API}?run=${lastDry.id}`} target="_blank" rel="noreferrer">
              Open the last dry-run email
            </a>
          </p>
        )}
      </section>

      <section className={`${s.panel} ${s.wide}`}>
        <h2 className={s.panelTitle}>Run log</h2>
        {runs.length === 0 ? (
          <p className={s.sub}>No runs yet.</p>
        ) : (
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Kind</th>
                  <th>Meetings read</th>
                  <th>With CRM companies</th>
                  <th>CRM changes</th>
                  <th>Email</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td className={s.strong}>{when(r.started_at)}</td>
                    <td>{r.dry ? 'Dry run' : r.trigger === 'schedule' ? 'Scheduled' : 'Live'}</td>
                    <td>{r.meetings_read ?? '-'}</td>
                    <td>{r.meetings_matched ?? '-'}</td>
                    <td>{changesOf(r).filter((c) => c.status !== 'failed').length}</td>
                    <td>{r.error ? `Failed: ${r.error}` : r.finished_at ? (r.email_status ?? '-') : 'Running'}</td>
                    <td>
                      {r.finished_at && !r.error && (
                        <a className={s.listLink} href={`${API}?run=${r.id}`} target="_blank" rel="noreferrer">
                          View email
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
