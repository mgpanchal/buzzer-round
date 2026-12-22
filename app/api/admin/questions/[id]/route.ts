import { z } from 'zod';
import { db } from '@/lib/db';
import { liveHub } from '@/lib/hubRef';
import { json } from '@/lib/http';
import { QuestionInputSchema } from '@/lib/questions';
import { guard } from '@/lib/session';
import { deleteQuestion, listChanges, questionView, updateQuestion } from '@/lib/store';

type Ctx = { params: Promise<{ id: string }> };
const gone = () => json({ ok: false, message: 'This question is not there any more.' }, 404);

export async function GET(req: Request, ctx: Ctx) {
  const g = await guard(req, false);
  if (g) return g;
  const id = Number((await ctx.params).id);
  const q = questionView(db(), id);
  return q ? json({ ok: true, question: q, changes: listChanges(db(), id, 8) }) : gone();
}

export async function PUT(req: Request, ctx: Ctx) {
  const g = await guard(req);
  if (g) return g;
  const id = Number((await ctx.params).id);
  const p = z.object({ question: QuestionInputSchema, version: z.number().int().optional() }).safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ ok: false, message: p.error.issues[0]?.message ?? 'Check the question.' }, 400);
  const d = db();
  const r = updateQuestion(d, id, p.data.question, p.data.version);
  if (!r.ok) return r.current ? json({ ok: false, conflict: true, message: 'Someone else changed this question while you were editing.', current: questionView(d, id) }, 409) : gone();
  liveHub()?.refreshData();
  return json({ ok: true, question: questionView(d, id), changes: listChanges(d, id, 8) });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = await guard(req);
  if (g) return g;
  if (!deleteQuestion(db(), Number((await ctx.params).id))) return gone();
  liveHub()?.refreshData();
  return json({ ok: true });
}
