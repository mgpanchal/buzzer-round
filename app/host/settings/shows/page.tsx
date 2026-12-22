import type { Metadata } from 'next';
import { ShowsPage } from '@/components/admin/OtherPages';
import { showSummaries } from '@/lib/adminData';
import { db } from '@/lib/db';
import { requireSignIn } from '@/lib/session';
import { currentShowId, listBackups } from '@/lib/store';

export const metadata: Metadata = { title: 'Shows and backups' };
export const dynamic = 'force-dynamic';

export default async function Shows() {
  await requireSignIn();
  const d = db();
  return <ShowsPage initialShows={showSummaries(d, currentShowId(d))} initialBackups={listBackups()} />;
}
