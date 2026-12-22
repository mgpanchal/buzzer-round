import { db } from '@/lib/db';
import { liveHub } from '@/lib/hubRef';
import { json } from '@/lib/http';
import { guard } from '@/lib/session';
import { audit, forgetAllPhones } from '@/lib/store';

/** POST: forget every paired phone; each team must scan again. */
export async function POST(req: Request) {
  const g = await guard(req);
  if (g) return g;
  const d = db();
  forgetAllPhones(d);
  audit(d, 'host', 'Forgot all phones');
  liveHub()?.dropPhones();
  return json({ ok: true });
}
