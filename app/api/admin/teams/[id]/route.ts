import { db } from '@/lib/db';
import { liveHub } from '@/lib/hubRef';
import { json } from '@/lib/http';
import { guard } from '@/lib/session';
import { audit, listTeams, renewBuzzCode } from '@/lib/store';

/** POST: a new buzzer code for this team (its phone is unpaired and must scan the new code). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g) return g;
  const { id } = await ctx.params;
  const d = db();
  if (!listTeams(d).some((t) => t.id === id)) return json({ ok: false, message: 'Unknown team.' }, 404);
  const code = renewBuzzCode(d, id);
  audit(d, 'host', `New buzzer code for ${id}`);
  liveHub()?.kickTeam(id);
  return json({ ok: true, code, teams: listTeams(d) });
}
