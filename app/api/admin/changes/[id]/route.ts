import { db } from '@/lib/db';
import { liveHub } from '@/lib/hubRef';
import { json } from '@/lib/http';
import { guard } from '@/lib/session';
import { listChanges, questionView, undoChange } from '@/lib/store';

/** POST: take this change back. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g) return g;
  const d = db();
  const q = undoChange(d, Number((await ctx.params).id));
  if (!q) return json({ ok: false, message: 'That change was already taken back.' }, 409);
  liveHub()?.refreshData();
  return json({ ok: true, question: questionView(d, q.id), changes: listChanges(d, q.id, 8) });
}
