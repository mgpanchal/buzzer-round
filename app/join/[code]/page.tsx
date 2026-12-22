import ClientOnly from '@/components/ClientOnly';
import type { Metadata, Viewport } from 'next';
import Buzzer from '@/components/phone/Buzzer';

export const metadata: Metadata = { title: 'Team buzzer' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, userScalable: false, themeColor: '#0a0718' };

export default async function JoinCode({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const clean = /^[A-Za-z]{2,3}-\d{4}$/.test(code) ? code.toUpperCase() : undefined;
  return (
    <ClientOnly>
      <Buzzer code={clean} />
    </ClientOnly>
  );
}
