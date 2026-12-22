import type { Metadata, Viewport } from 'next';
import { Bricolage_Grotesque, Hind, JetBrains_Mono } from 'next/font/google';
import './globals.css';

// Self-hosted at build time: the projector never needs Google Fonts on the night. The same letters as Name
// Scramble; Hind draws the Hindi ones, which Bricolage Grotesque does not have.
const display = Bricolage_Grotesque({ variable: '--font-d', subsets: ['latin'], display: 'swap', axes: ['opsz'] });
const hindi = Hind({ variable: '--font-hi', subsets: ['devanagari'], weight: ['500', '700'], display: 'swap', adjustFontFallback: false });
const mono = JetBrains_Mono({ variable: '--font-m', subsets: ['latin'], weight: ['500', '700'], display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL('https://mpanchal.com/buzzer/'),
  title: { default: 'Buzzer Round', template: '%s · Buzzer Round' },
  description: 'The office quiz: questions, songs, videos and pictures, with one phone buzzer per team.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#0A0718',
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${hindi.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
