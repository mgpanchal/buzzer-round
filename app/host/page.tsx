import ClientOnly from '@/components/ClientOnly';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import HostConsole from '@/components/host/HostConsole';
import { currentRole } from '@/lib/session';

export const metadata: Metadata = { title: 'Host' };

export default async function HostPage() {
  const role = await currentRole();
  if (!role) redirect('/host/login/');
  return (
    <ClientOnly>
      <HostConsole />
    </ClientOnly>
  );
}
