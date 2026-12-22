import type { Metadata } from 'next';
import RulesPage from '@/components/admin/RulesPage';
import { db } from '@/lib/db';
import { requireSignIn } from '@/lib/session';
import { getRules, questionViews } from '@/lib/store';

export const metadata: Metadata = { title: 'Rules and timers' };
export const dynamic = 'force-dynamic';

export default async function Rules() {
  await requireSignIn();
  const d = db();
  const qs = questionViews(d).filter((q) => q.check.status === 'ready');
  return <RulesPage initial={getRules(d)} counts={[1, 2, 3, 4, 5].map((r) => qs.filter((q) => q.round === r).length)} />;
}
