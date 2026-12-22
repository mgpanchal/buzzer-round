import type { Metadata } from 'next';
import { TeamsPage } from '@/components/admin/OtherPages';
import { db } from '@/lib/db';
import { requireSignIn } from '@/lib/session';
import { listTeams } from '@/lib/store';

export const metadata: Metadata = { title: 'Teams' };
export const dynamic = 'force-dynamic';

export default async function Teams() {
  await requireSignIn();
  return <TeamsPage initial={listTeams(db())} />;
}
