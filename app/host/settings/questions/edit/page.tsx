import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import QuestionEditor from '@/components/admin/QuestionEditor';
import { db } from '@/lib/db';
import { KINDS, type Kind } from '@/lib/questions';
import { requireSignIn } from '@/lib/session';
import { getRules, listChanges, listQuestions, listTeams, questionView } from '@/lib/store';

export const metadata: Metadata = { title: 'Question' };
export const dynamic = 'force-dynamic';

export default async function EditQuestion({ searchParams }: { searchParams: Promise<{ id?: string; round?: string; kind?: string }> }) {
  await requireSignIn();
  const p = await searchParams;
  const d = db();
  const q = p.id ? questionView(d, Number(p.id)) : null;
  if (p.id && !q) redirect('/host/settings/questions/');
  const round = Number(p.round ?? 1);
  return (
    <QuestionEditor
      key={q ? `q${q.id}` : 'new'}
      initial={q}
      initialChanges={q ? listChanges(d, q.id, 8) : []}
      siblings={listQuestions(d).map((x) => ({ id: x.id, round: x.round }))}
      rules={getRules(d)}
      teams={listTeams(d)}
      round={Number.isInteger(round) && round >= 0 && round <= 5 ? round : 1}
      kind={KINDS.includes(p.kind as Kind) ? (p.kind as Kind) : 'text'}
    />
  );
}
