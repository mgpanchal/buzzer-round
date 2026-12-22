import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { envPin, sessionSecret } from './config';
import { checkHash, getSetting, sessionGen } from './store';

/**
 * One person runs everything: one PIN opens the control room and the settings. Signing in gives a signed,
 * http-only cookie. "Sign out everywhere" bumps a generation number in the database, which every token
 * carries, so old cookies stop working at once. Phones get their own signed token per team and device.
 */

export type Role = 'host';
export const COOKIE = 'bzr_session';
export const MAX_AGE = 7 * 24 * 60 * 60;

function sign(payload: string) {
  return crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
}
function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** The one PIN: a PIN changed in Settings (stored hashed) wins over the one in the environment. */
export function pinOk(d: DatabaseSync, input: string): boolean {
  const stored = getSetting(d, 'pin');
  if (stored) return checkHash(input, stored);
  try {
    return safeEqual(sha(input), sha(envPin()));
  } catch {
    return false; // no PIN is configured: nothing can match
  }
}

export function makeSession(d: DatabaseSync, role: Role, now = Date.now()): string {
  const payload = `${role}.${sessionGen(d)}.${Math.floor(now / 1000) + MAX_AGE}`;
  return `${payload}.${sign(payload)}`;
}

export function readSession(d: DatabaseSync, token: string | undefined | null, now = Date.now()): Role | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [role, gen, exp, sig] = parts;
  if (role !== 'host' || !/^\d+$/.test(gen) || !/^\d+$/.test(exp)) return null;
  if (!safeEqual(sig, sign(`${role}.${gen}.${exp}`))) return null;
  if (Number(exp) <= Math.floor(now / 1000) || Number(gen) !== sessionGen(d)) return null;
  return role;
}

export function cookieFromHeader(header: string | undefined | null, name = COOKIE): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/* ------------------------------------------------------------------ phones */

export function makePhoneToken(team: string, device: string): string {
  return `${team}.${device}.${sign(`phone:${team}:${device}`)}`;
}
export function readPhoneToken(token: string | null | undefined): { team: string; device: string } | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [team, device, sig] = parts;
  if (!/^[A-Z]{2,3}$/.test(team) || !/^[\w-]{8,64}$/.test(device)) return null;
  return safeEqual(sig, sign(`phone:${team}:${device}`)) ? { team, device } : null;
}
