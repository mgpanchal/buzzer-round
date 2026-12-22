import type { Metadata } from 'next';
import { QuestionList } from '@/components/admin/QuestionList';
import { db } from '@/lib/db';
import { requireSignIn } from '@/lib/session';
import { getRules, listChanges, questionViews } from '@/lib/store';

export const metadata: Metadata = { title: 'Questions' };
export const dynamic = 'force-dynamic';

export default async function QuestionsPage({ searchParams }: { searchParams: Promise<{ round?: string }> }) {
  await requireSignIn();
  const round = Number((await searchParams).round ?? 1);
  const d = db();
  return <QuestionList initial={questionViews(d)} rules={getRules(d)} startRound={Number.isInteger(round) && round >= 0 && round <= 5 ? round : 1} changes={listChanges(d, undefined, 6)} />;
}
