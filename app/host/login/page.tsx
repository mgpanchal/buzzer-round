import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import LoginForm from '@/components/LoginForm';
import { currentRole } from '@/lib/session';

export const metadata: Metadata = { title: 'Sign in' };

export default async function HostLogin() {
  if (await currentRole()) redirect('/host/');
  return <LoginForm next="/buzzer/host/" />;
}
