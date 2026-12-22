import { redirect } from 'next/navigation';
import { Shell } from '@/components/admin/kit';
import { db } from '@/lib/db';
import { currentRole } from '@/lib/session';
import { gameQuestions } from '@/lib/store';

export const dynamic = 'force-dynamic';

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  if (!(await currentRole())) redirect('/host/login/');
  return <Shell badge={String(gameQuestions(db()).length)}>{children}</Shell>;
}
