import { cookies } from 'next/headers';
import { z } from 'zod';
import { COOKIE, makeSession, MAX_AGE, pinOk } from '@/lib/auth';
import { db } from '@/lib/db';
import { clientIp, failureCounter, json, sameOrigin } from '@/lib/http';
import { audit } from '@/lib/store';

/**
 * POST /buzzer/api/login/ {pin}. One PIN opens the live show and the settings. A short PIN needs tight limits:
 * 5 wrong tries per network in 15 minutes, and 20 in an hour for the whole site.
 */
const perIp = failureCounter(5, 15 * 60 * 1000);
const site = failureCounter(20, 60 * 60 * 1000);
const body = z.object({ pin: z.string().min(1).max(200) });

export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ ok: false, message: 'Not allowed.' }, 403);
  const p = body.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ ok: false, message: 'Type the PIN.' }, 400);
  const ip = clientIp(req);
  const tooMany = 'Too many wrong tries. Wait 15 minutes, then try again.';
  if (perIp.blocked(ip) || site.blocked('all')) return json({ ok: false, message: tooMany }, 429);
  const d = db();
  if (!pinOk(d, p.data.pin)) {
    perIp.add(ip);
    site.add('all');
    return perIp.blocked(ip) ? json({ ok: false, message: tooMany }, 429) : json({ ok: false, message: 'That PIN is not right.' }, 401);
  }
  (await cookies()).set(COOKIE, makeSession(d, 'host'), { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/buzzer', maxAge: MAX_AGE });
  audit(d, 'host', 'Signed in');
  return json({ ok: true });
}
