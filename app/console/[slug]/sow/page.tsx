/**
 * Statement of Works page — /console/[slug]/sow.
 *
 * Renders the in-Console, editable SoW generated from the engagement's
 * Blueprint. Team users can generate / regenerate and edit every field;
 * client-scope viewers (if they reach it) see a read-only document. The
 * "delete this page" instructional pages from the source templates are not
 * reproduced.
 *
 * No PDF export and no readiness gate in this build (manual export for now).
 */

import { notFound } from 'next/navigation';
import Link from 'next/link';
import YAML from 'yaml';
import { isValidConsoleSlug } from '@/app/console/_config/clients';
import { readClientFile } from '@/lib/github-client';
import { getCurrentUser, userHasClientAccess } from '@/lib/console-auth';
import { readSowDoc } from '@/lib/sow/sow-io';
import { SowDocument } from './_components/SowDocument';
import { SowToolbar } from './_components/SowToolbar';
import { SowGenerateButton } from './_components/SowGenerateButton';
import { SowPrintButton } from './_components/SowPrintButton';
import type { SowViewerScope } from './_components/SowField';
import localFont from 'next/font/local';
import s from './sow.module.css';

export const dynamic = 'force-dynamic';

// Cursive signature font. Exposed as a CSS variable consumed by .cursive in
// sow.module.css; both the Polynize and Client signatures use it. Self-hosted
// (app/_fonts) so the build never downloads from Google Fonts.
const dancingScript = localFont({
  src: [
    { path: '../../../_fonts/dancing-script-latin.woff2', weight: '600', style: 'normal' },
  ],
  variable: '--font-dancing-script',
  display: 'swap',
  declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
});

async function loadClientMeta(
  slug: string
): Promise<{ name: string; leadEmail: string } | null> {
  try {
    const raw = await readClientFile(slug, '.polynize/client-config.yaml');
    const cfg = (YAML.parse(raw) ?? {}) as {
      client?: { name?: string; lead_email?: string };
    };
    return {
      name: cfg?.client?.name ?? slug,
      leadEmail: cfg?.client?.lead_email ?? '',
    };
  } catch {
    return null; // not an engagement repo
  }
}

export default async function SowPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (!isValidConsoleSlug(slug)) notFound();

  const user = await getCurrentUser();
  if (user && !userHasClientAccess(user, slug)) notFound();

  const meta = await loadClientMeta(slug);
  if (meta === null) notFound();
  const clientName = meta.name;

  const isTeamUser = user?.scope.type === 'team';
  const viewerScope: SowViewerScope =
    user?.scope.type === 'team'
      ? 'team'
      : user?.scope.type === 'client'
        ? 'client'
        : 'anon';
  const doc = await readSowDoc(slug);

  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL ?? 'https://pam.polynize.ai';
  const sowUrl = `${baseUrl}/console/${slug}/sow`;
  const clientEmail = meta.leadEmail || doc?.human.billing_email || '';

  return (
    <>
      <div className={s.bgPattern} aria-hidden />
      <div className={`${s.page} ${dancingScript.variable}`}>
        <header className={s.pageHeader}>
          <div className={s.eyebrow}>
            POLYNIZE AGENTIC MANAGEMENT CONSOLE · STATEMENT OF WORKS
          </div>
          <h1 className={s.pageTitle}>{clientName}</h1>
          <div className={s.headerActions}>
            <Link href={`/console/${slug}/blueprint`} className={s.backLink}>
              ← Blueprint
            </Link>
            {doc && <SowPrintButton />}
            {isTeamUser && <SowGenerateButton slug={slug} exists={!!doc} />}
          </div>
        </header>

        {doc ? (
          <>
            <SowToolbar
              doc={doc}
              scope={viewerScope}
              clientEmail={clientEmail}
              sowUrl={sowUrl}
            />
            <SowDocument doc={doc} slug={slug} viewerScope={viewerScope} />
          </>
        ) : (
          <div className={s.empty}>
            <p className={s.emptyLead}>
              No Statement of Works has been generated for this engagement yet.
            </p>
            <p className={s.muted}>
              {isTeamUser
                ? 'Generate one from the Blueprint with the button above. Blueprint-derived fields auto-fill; commercial and legal fields show as NEEDS INPUT for the team to complete. The Service Agreement is included as Annexure A.'
                : 'It will appear here once the Polynize team generates it.'}
            </p>
          </div>
        )}
      </div>
    </>
  );
}
