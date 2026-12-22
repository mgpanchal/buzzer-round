import { z } from 'zod';
import { db } from '@/lib/db';
import { liveHub } from '@/lib/hubRef';
import { json } from '@/lib/http';
import { guard } from '@/lib/session';
import { audit, listTeams, saveTeams, TeamEditSchema } from '@/lib/store';

export async function GET(req: Request) {
  const g = await guard(req, false);
  if (g) return g;
  return json({ ok: true, teams: listTeams(db()) });
}

export async function PUT(req: Request) {
  const g = await guard(req);
  if (g) return g;
  const parsed = z.array(TeamEditSchema).safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    return json({ ok: false, message: i?.message ?? 'Check the teams.', team: typeof i?.path[0] === 'number' ? i.path[0] : undefined, field: i?.path[1] }, 400);
  }
  const d = db();
  const known = new Set(listTeams(d).map((t) => t.id));
  if (parsed.data.some((t) => !known.has(t.id))) return json({ ok: false, message: 'Unknown team.' }, 400);
  const names = parsed.data.map((t) => t.name.toLowerCase());
  if (new Set(names).size !== names.length) return json({ ok: false, message: 'Two teams have the same name.' }, 400);
  saveTeams(d, parsed.data);
  audit(d, 'host', 'Saved teams');
  liveHub()?.refreshData();
  return json({ ok: true, teams: listTeams(d) });
}
