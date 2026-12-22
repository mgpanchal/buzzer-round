import { cookies } from 'next/headers';
import { z } from 'zod';
import { COOKIE, makeSession, MAX_AGE, pinOk } from '@/lib/auth';
import { db } from '@/lib/db';
import { liveHub } from '@/lib/hubRef';
import { clientIp, failureCounter, json } from '@/lib/http';
import { guard } from '@/lib/session';
import { audit, bumpSessionGen, setPin } from '@/lib/store';

const failures = failureCounter(5, 15 * 60 * 1000);
const Body = z.discriminatedUnion('do', [
  z.object({ do: z.literal('pin'), current: z.string().min(1, 'Type the PIN you use now'), next: z.string().min(4, 'Use at least 4 characters').max(100).refine((s) => !/\s/.test(s), 'No spaces, please') }),
  z.object({ do: z.literal('signoutAll') }),
]);

/** Changes the PIN, or signs every laptop out. Both end all other sign-ins; this laptop stays signed in after a PIN change. */
export async function POST(req: Request) {
  const g = await guard(req);
  if (g) return g;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ ok: false, message: p.error.issues[0]?.message ?? 'Bad request.' }, 400);
  const d = db();
  if (p.data.do === 'pin') {
    const ip = clientIp(req);
    if (failures.blocked(ip)) return json({ ok: false, message: 'Too many wrong tries. Wait 15 minutes.' }, 429);
    if (!pinOk(d, p.data.current)) {
      failures.add(ip);
      return json({ ok: false, message: 'The PIN you use now is not right.' }, 400);
    }
    setPin(d, p.data.next);
  }
  bumpSessionGen(d);
  if (p.data.do === 'pin') (await cookies()).set(COOKIE, makeSession(d, 'host'), { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/buzzer', maxAge: MAX_AGE });
  audit(d, 'host', p.data.do === 'pin' ? 'Changed the PIN' : 'Signed out everywhere');
  liveHub()?.revalidateHosts();
  return json({ ok: true });
}
