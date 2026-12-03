import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import './tactile.css';
import { Analytics } from '@vercel/analytics/next';
import { AttributionCapture } from './_components/AttributionCapture';

// Self-hosted copies of the Google Fonts latin files (app/_fonts), so the build never
// downloads from Google. Same weights, CSS variables and swap behaviour as before.
const spaceGrotesk = localFont({
  src: [
    { path: './_fonts/space-grotesk-latin.woff2', weight: '400', style: 'normal' },
    { path: './_fonts/space-grotesk-latin.woff2', weight: '500', style: 'normal' },
    { path: './_fonts/space-grotesk-latin.woff2', weight: '600', style: 'normal' },
    { path: './_fonts/space-grotesk-latin.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-space-grotesk',
  display: 'swap',
  declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
});

const inter = localFont({
  src: [
    { path: './_fonts/inter-latin.woff2', weight: '400', style: 'normal' },
    { path: './_fonts/inter-latin.woff2', weight: '500', style: 'normal' },
  ],
  variable: '--font-inter',
  display: 'swap',
  declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
});

const jetbrainsMono = localFont({
  src: [
    { path: './_fonts/jetbrains-mono-latin.woff2', weight: '400', style: 'normal' },
    { path: './_fonts/jetbrains-mono-latin.woff2', weight: '500', style: 'normal' },
  ],
  variable: '--font-jetbrains-mono',
  display: 'swap',
  declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
});

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://polynize.ai';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Polynize | Humans, Amplified',
    template: '%s · Polynize',
  },
  description:
    'Polynize builds the human capability that makes an AI economy work. Map the work that is choking your business, see every capability scored against what good looks like, and get the plan that trains your people first and deploys the agents around them.',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/favicon-32x32.png', type: 'image/png', sizes: '32x32' },
      { url: '/favicon-192x192.png', type: 'image/png', sizes: '192x192' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
  openGraph: {
    type: 'website',
    url: SITE_URL,
    siteName: 'Polynize',
    title: 'Polynize | Humans, Amplified',
    description:
      'Every capability benchmarked against what good looks like. We train your people first, then deploy the agents around them.',
    images: [
      {
        url: '/favicon-192x192.png',
        width: 192,
        height: 192,
        alt: 'Polynize',
      },
    ],
  },
  twitter: {
    card: 'summary',
    title: 'Polynize | Humans, Amplified',
    description:
      'Every capability benchmarked against what good looks like. We train your people first, then deploy the agents around them.',
    images: ['/favicon-192x192.png'],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${spaceGrotesk.variable} ${inter.variable} ${jetbrainsMono.variable}`}>
      <body data-depth="tactile" suppressHydrationWarning>
        {/* Apply the saved theme before paint to avoid a flash, but ONLY on
            console routes: the public site is dark-only, so light mode must not
            leak to it on a hard load. Client nav in/out is handled by the
            console ThemeToggle's mount/unmount. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{if(location.pathname.indexOf('/console')===0&&localStorage.getItem('pam-theme')==='light')document.body.classList.add('theme-light')}catch(e){}",
          }}
        />
        {children}
        {/* Pageviews. Custom events go through lib/analytics, which forwards to the same
            SDK; without this component mounted those calls are no-ops. */}
        <Analytics />
        {/* Which post sent this visitor (D97). Reads utm labels off the arrival url once; renders nothing. */}
        <AttributionCapture />
      </body>
    </html>
  );
}
