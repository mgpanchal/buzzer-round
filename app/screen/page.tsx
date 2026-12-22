import ClientOnly from '@/components/ClientOnly';
import type { Metadata } from 'next';
import Screen from '@/components/screen/Screen';

export const metadata: Metadata = { title: 'Projector' };

export default function ScreenPage() {
  return (
    <ClientOnly>
      <Screen />
    </ClientOnly>
  );
}
