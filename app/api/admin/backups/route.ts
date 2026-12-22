import { z } from 'zod';
import { db } from '@/lib/db';
import { liveHub } from '@/lib/hubRef';
import { json } from '@/lib/http';
import { guard } from '@/lib/session';
import { audit, backupNow, listBackups, restoreBackup } from '@/lib/store';

export async function GET(req: Request) {
  return (await guard(req, false)) ?? json({ ok: true, backups: listBackups() });
}

const Body = z.discriminatedUnion('do', [z.object({ do: z.literal('make') }), z.object({ do: z.literal('restore'), file: z.string().max(120) })]);

export async function POST(req: Request) {
  const g = await guard(req);
  if (g) return g;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ ok: false, message: 'Bad request.' }, 400);
  const d = db();
  if (p.data.do === 'make') {
    audit(d, 'host', `Backup ${backupNow(d, 'manual').file}`);
    return json({ ok: true, backups: listBackups() });
  }
  if (liveHub()?.summary().onAir) return json({ ok: false, message: 'A question is on air. Show its answer first, then bring the backup back.' }, 409);
  try {
    const r = restoreBackup(d, p.data.file);
    audit(d, 'host', `Brought back ${p.data.file}`);
    liveHub()?.refreshData();
    return json({ ok: true, questions: r.questions, backups: listBackups() });
  } catch (e) {
    return json({ ok: false, message: (e as Error).message }, 400);
  }
}
