import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { COOKIE, readSession, type Role } from './auth';
import { db } from './db';
import { json, sameOrigin } from './http';

/** Session helpers for pages and API routes (Next.js only; the hub reads the cookie from the upgrade request). */

export async function currentRole(): Promise<Role | null> {
  const jar = await cookies();
  return readSession(db(), jar.get(COOKIE)?.value);
}

/** Error response unless the caller is signed in (and, for a change, calls from our own page). */
export async function guard(req: Request, write = true): Promise<Response | null> {
  if (write && !sameOrigin(req)) return json({ ok: false, message: 'Not allowed.' }, 403);
  const role = await currentRole();
  if (!role) return json({ ok: false, message: 'Your sign-in has expired. Please sign in again.' }, 401);
  return null;
}

/** Every settings page calls this itself: a check in the shared layout alone does not protect a page's data. */
export async function requireSignIn() {
  if (!(await currentRole())) redirect('/host/login/');
}
