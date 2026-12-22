import ClientOnly from '@/components/ClientOnly';
import type { Metadata, Viewport } from 'next';
import Buzzer from '@/components/phone/Buzzer';

export const metadata: Metadata = { title: 'Team buzzer' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, userScalable: false, themeColor: '#0a0718' };

export default function JoinPage() {
  return (
    <ClientOnly>
      <Buzzer />
    </ClientOnly>
  );
}
