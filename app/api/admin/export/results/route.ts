import { db } from '@/lib/db';
import { resultsWorkbook } from '@/lib/excel';
import { describe, replay } from '@/lib/game/engine';
import { guard } from '@/lib/session';
import { currentShowId, listEvents, listTeams } from '@/lib/store';

/** Results of the current show (host or admin): standings, every question and the full log. */
export async function GET(req: Request) {
  const g = await guard(req, false);
  if (g) return g;
  const d = db();
  const evs = listEvents(d, currentShowId(d));
  const s = replay(evs.filter((e) => !e.undone));
  const names = new Map(listTeams(d).map((t) => [t.id, t.name]));
  const log = evs.map((e) => ({ at: e.at, text: describe(e.ev, (id) => names.get(id) ?? id, s), undone: e.undone }));
  const buf = await resultsWorkbook(d, s, log);
  return new Response(new Uint8Array(buf), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="Buzzer_Round_Results.xlsx"', 'Cache-Control': 'no-store' } });
}
