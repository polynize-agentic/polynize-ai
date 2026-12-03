/**
 * /christmas26: the invite page for the Polynize Christmas Party, 17 December 2026 (D128).
 *
 * Built from Evelyn's brief of 24 November 2026. About 30 guests open it on a phone from a
 * personal message. It is private: kept on polynize.ai by middleware.ts (D127 sends every other
 * page to polynize.io), `noindex, nofollow` here and site-wide, and linked from nowhere.
 *
 * The look copies polynize.io (black, Inter, mint, the amber-to-mint cohort curve under a dashed
 * gold benchmark), because that is the public site guests know. The tree is that curve.
 *
 * `?n=Stuart` greets Stuart and fills in his name. `?test=1` marks replies as tests.
 */

import type { Metadata } from 'next';
import Image from 'next/image';
import localFont from 'next/font/local';
import s from './christmas26.module.css';
import { CurveTree } from './CurveTree';
import { RsvpClosed, RsvpForm } from './RsvpForm';
import { GETTING_THERE, GOOD_TO_KNOW, contactPhone, type InfoRow, type Phone } from './content';
import { EVENT, OG_IMAGE_URL, PAGE_URL, directionsUrl, isRsvpOpen, linkNameFrom } from '@/lib/christmas26/event';

/** polynize.io sets its headings in Inter 700 and its buttons in 600; the root layout loads 400 and 500 only.
 * Self-hosted from app/_fonts so the build never downloads from Google Fonts. */
const inter = localFont({
  src: [
    { path: '../_fonts/inter-latin.woff2', weight: '400', style: 'normal' },
    { path: '../_fonts/inter-latin.woff2', weight: '500', style: 'normal' },
    { path: '../_fonts/inter-latin.woff2', weight: '600', style: 'normal' },
    { path: '../_fonts/inter-latin.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
});

const OG_DESCRIPTION = 'Thursday 17 December, 6pm to 9pm, Commons Bar, Melbourne. From Shourov and Marrs.';

export const metadata: Metadata = {
  title: { absolute: EVENT.title },
  description: OG_DESCRIPTION,
  robots: { index: false, follow: false, googleBot: { index: false, follow: false } },
  openGraph: {
    type: 'website',
    url: PAGE_URL,
    siteName: 'Polynize',
    title: EVENT.title,
    description: OG_DESCRIPTION,
    images: [
      {
        url: OG_IMAGE_URL,
        width: 1200,
        height: 630,
        alt: 'Polynize Christmas Party: a Christmas tree drawn as a performance curve.',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: EVENT.title,
    description: OG_DESCRIPTION,
    images: [OG_IMAGE_URL],
  },
};

/** The page reads `?n=` and the clock (replies close after 4 December), so it renders per request. */
export const dynamic = 'force-dynamic';

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** A row's text, with `{phone}` as a tap-to-call link, or dropped ("call Marrs") with no number set. */
function RowText({ text, phone }: { text: string; phone: Phone | null }) {
  if (!text.includes('{phone}')) return <>{text}</>;
  if (!phone) return <>{text.replace(/ on \{phone\}/g, '')}</>;
  const parts = text.split('{phone}');
  return (
    <>
      {parts.map((part, i) => (
        <span key={i}>
          {part}
          {i < parts.length - 1 && (
            <a href={`tel:${phone.tel}`} className={s.tel}>
              {phone.display}
            </a>
          )}
        </span>
      ))}
    </>
  );
}

function Rows({ rows, phone = null }: { rows: InfoRow[]; phone?: Phone | null }) {
  return (
    <dl className={s.card}>
      {rows.map((row) => (
        <div key={row.label} className={s.row}>
          <dt className={s.rowLabel}>{row.label}</dt>
          <dd className={s.rowValue}>
            {row.text && <RowText text={row.text} phone={phone} />}
            {row.email && (
              <>
                Email <a href={`mailto:${row.email}`}>{row.email}</a>.
              </>
            )}
            {row.pending && <span className={s.pending}>{row.pending}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default async function Christmas26Page({ searchParams }: PageProps) {
  const params = await searchParams;
  const linkName = linkNameFrom(params.n);
  const test = params.test === '1';
  const open = isRsvpOpen();
  const phone = contactPhone();

  const details: InfoRow[] = [
    { label: 'Date', text: EVENT.dateLabel },
    { label: 'Time', text: EVENT.timeLabel },
    { label: 'Place', text: EVENT.placeLabel },
    { label: "What's on", text: EVENT.whatsOn },
  ];

  return (
    <div className={`${inter.className} ${s.page}`}>
      {test && (
        <p className={s.testBanner}>Test mode. Replies sent from this page have &quot;TEST&quot; at the start of the email subject.</p>
      )}

      <header className={s.header}>
        <Image
          src="/assets/logo-text-white.png"
          alt="Polynize"
          width={4373}
          height={1196}
          className={s.logo}
          sizes="120px"
          priority
        />
        <a href="#rsvp" className={s.headerLink}>
          RSVP
        </a>
      </header>

      <main>
        <section className={s.hero}>
          <div className={s.heroText}>
            {linkName && <p className={s.greeting}>Dear {linkName},</p>}
            <h1 className={s.title}>
              <span className={s.titleLead}>Polynize</span> <span className={s.titleAccent}>Christmas Party</span>
            </h1>
            <p className={s.lede}>
              Shourov and Marrs invite you to a night to thank the people who have been pivotal in getting Polynize
              where it is today.
            </p>
            {/* The facts a guest needs before replying, now that the RSVP comes straight after the hero. */}
            <ul className={s.facts}>
              <li>{EVENT.shortDateLabel}</li>
              <li>{EVENT.timeLabel}</li>
              <li>Commons Bar, Melbourne</li>
            </ul>
          </div>
          <figure className={s.treeFigure}>
            <CurveTree />
            <figcaption className={s.tieIn}>
              Every performance curve has people behind it. Thank you for being part of ours.
            </figcaption>
          </figure>
        </section>

        {/* RSVP first (Marrs, 25 November). The calendar is offered only after a "yes". */}
        <section id="rsvp" className={`${s.section} ${s.rsvpSection}`} aria-labelledby="xmas-rsvp">
          <div className={s.rsvpCard}>
            <h2 id="xmas-rsvp" className={s.h2}>
              Will you <strong>join us?</strong>
            </h2>
            <div className={s.rule} aria-hidden="true" />
            {open ? <RsvpForm linkName={linkName} test={test} /> : <RsvpClosed />}
          </div>
        </section>

        <section className={s.section} aria-labelledby="xmas-details">
          <h2 id="xmas-details" className={s.h2}>
            The <strong>details</strong>
          </h2>
          <div className={s.rule} aria-hidden="true" />
          <Rows rows={details} />
          <div className={s.actionsWrap}>
            <div className={s.actions}>
              <a className={s.btnSecondary} href={directionsUrl()} target="_blank" rel="noopener noreferrer">
                Get directions
              </a>
            </div>
          </div>
        </section>

        <section className={s.section} aria-labelledby="xmas-getting-there">
          <h2 id="xmas-getting-there" className={s.h2}>
            Getting <strong>there</strong>
          </h2>
          <div className={s.rule} aria-hidden="true" />
          <Rows rows={GETTING_THERE} phone={phone} />
        </section>

        <section className={s.section} aria-labelledby="xmas-good-to-know">
          <h2 id="xmas-good-to-know" className={s.h2}>
            Good to <strong>know</strong>
          </h2>
          <div className={s.rule} aria-hidden="true" />
          <Rows rows={GOOD_TO_KNOW} phone={phone} />
        </section>
      </main>

      <footer className={s.footer}>
        <p className={s.thanks}>With thanks, Shourov Bhattacharya and Marrs Coiro, co-founders of Polynize.</p>
        <Image
          src="/assets/logo-text-white.png"
          alt="Polynize"
          width={4373}
          height={1196}
          className={s.footerLogo}
          sizes="140px"
        />
      </footer>
    </div>
  );
}
