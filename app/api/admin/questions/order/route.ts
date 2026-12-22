import { z } from 'zod';
import { db } from '@/lib/db';
import { liveHub } from '@/lib/hubRef';
import { json } from '@/lib/http';
import { guard } from '@/lib/session';
import { orderRound, questionViews } from '@/lib/store';

/** POST {round, ids}: the new order of one round. */
export async function POST(req: Request) {
  const g = await guard(req);
  if (g) return g;
  const p = z.object({ round: z.number().int().min(0).max(5), ids: z.array(z.number().int()).max(500) }).safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ ok: false, message: 'Bad request.' }, 400);
  const d = db();
  orderRound(d, p.data.round, p.data.ids);
  liveHub()?.refreshData();
  return json({ ok: true, questions: questionViews(d) });
}
