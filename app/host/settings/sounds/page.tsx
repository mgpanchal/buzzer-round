import type { Metadata } from 'next';
import { SoundsPage } from '@/components/admin/OtherPages';
import { db } from '@/lib/db';
import { requireSignIn } from '@/lib/session';
import { getSounds } from '@/lib/store';

export const metadata: Metadata = { title: 'Sounds' };
export const dynamic = 'force-dynamic';

export default async function Sounds() {
  await requireSignIn();
  return <SoundsPage initial={getSounds(db())} />;
}
