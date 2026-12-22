import { Deck, gameThree } from '@/lib/gameThree';
import { appendEvent, listTeams, getRules } from '@/lib/store';
import { z } from 'zod';
import { showSummaries } from '@/lib/adminData';
import { db } from '@/lib/db';
import { liveHub } from '@/lib/hubRef';
import { json } from '@/lib/http';
import { guard } from '@/lib/session';
import { audit, backupNow, createShow, currentShowId, deleteShow, listShows } from '@/lib/store';

export async function GET(req: Request) {
  const g = await guard(req, false);
  if (g) return g;
  const d = db();
  return json({ ok: true, shows: showSummaries(d, currentShowId(d)) });
}

const Body = z.discriminatedUnion('do', [
  z.object({ do: z.literal('new'), deck: Deck.optional(), name: z.string().trim().min(2, 'Give the show a name').max(40) }),
  z.object({ do: z.literal('switch'), id: z.number().int() }),
  z.object({ do: z.literal('delete'), id: z.number().int(), confirm: z.string() }),
]);

export async function POST(req: Request) {
  const g = await guard(req);
  if (g) return g;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ ok: false, message: p.error.issues[0]?.message ?? 'Bad request.' }, 400);
  const d = db();
  const hub = liveHub();
  const a = p.data;
  if (a.do === 'new') {
    backupNow(d, 'before-new-show');
    const id = createShow(d, a.name);
    if (a.deck) appendEvent(d, id, 1, Date.now(), {
      type: 'START', teams: listTeams(d).map(t => t.id), ...gameThree(a.deck, getRules(d)),
    });
    audit(d, 'host', `New show “${a.name}”`);
    hub?.switchShow(id);
  } else if (a.do === 'switch') {
    if (!listShows(d).some((s) => s.id === a.id)) return json({ ok: false, message: 'That show no longer exists.' }, 404);
    hub?.switchShow(a.id);
    audit(d, 'host', `Switched to show #${a.id}`);
  } else {
    const show = listShows(d).find((s) => s.id === a.id);
    if (!show) return json({ ok: false, message: 'That show no longer exists.' }, 404);
    if (show.id === currentShowId(d)) return json({ ok: false, message: 'You cannot delete the show that is open. Switch to another first.' }, 409);
    if (a.confirm.trim() !== show.name) return json({ ok: false, message: `Type the show name exactly (“${show.name}”) to delete it.` }, 400);
    backupNow(d, 'before-delete-show');
    deleteShow(d, a.id);
    audit(d, 'host', `Deleted show “${show.name}”`);
  }
  return json({ ok: true, shows: showSummaries(d, currentShowId(d)) });
}
