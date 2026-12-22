import { cookies } from 'next/headers';
import { COOKIE } from '@/lib/auth';
import { json, sameOrigin } from '@/lib/http';

export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ ok: false, message: 'Not allowed.' }, 403);
  const jar = await cookies();
  jar.delete({ name: COOKIE, path: '/buzzer' });
  return json({ ok: true });
}
