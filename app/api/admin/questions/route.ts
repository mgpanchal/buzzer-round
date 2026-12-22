import { db } from '@/lib/db';
import { liveHub } from '@/lib/hubRef';
import { json } from '@/lib/http';
import { QuestionInputSchema } from '@/lib/questions';
import { guard } from '@/lib/session';
import { createQuestion, questionView, questionViews } from '@/lib/store';

export async function GET(req: Request) {
  return (await guard(req, false)) ?? json({ ok: true, questions: questionViews(db()) });
}

export async function POST(req: Request) {
  const g = await guard(req);
  if (g) return g;
  const p = QuestionInputSchema.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ ok: false, message: p.error.issues[0]?.message ?? 'Check the question.' }, 400);
  const d = db();
  const q = createQuestion(d, p.data);
  liveHub()?.refreshData();
  return json({ ok: true, question: questionView(d, q.id) });
}
