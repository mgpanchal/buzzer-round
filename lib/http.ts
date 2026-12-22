/** Small helpers shared by the API routes. */

export const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

/**
 * Client IP for rate limiting. Apache appends the real address as the LAST X-Forwarded-For entry;
 * earlier entries come from the client and could be faked, so they are ignored.
 */
export function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  const parts = fwd ? fwd.split(',').map((p) => p.trim()).filter(Boolean) : [];
  return parts.at(-1) || req.headers.get('x-real-ip') || 'local';
}

/** Sliding-window limiter kept in memory (one server process). */
export function rateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (key: string, now = Date.now()): boolean => {
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= limit) {
      hits.set(key, recent);
      return false;
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 5000) for (const [k, v] of hits) if (v.every((t) => now - t >= windowMs)) hits.delete(k);
    return true;
  };
}

/** Same-origin check for host actions (the cookie is SameSite=Strict too; this is a second lock). */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true; // same-origin GET/navigation in some browsers
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Counts failures (e.g. wrong passkeys) per key in a sliding window; `blocked` checks without counting. */
export function failureCounter(limit: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  const recent = (key: string, now: number) => (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  return {
    blocked: (key: string, now = Date.now()) => recent(key, now).length >= limit,
    add: (key: string, now = Date.now()) => hits.set(key, [...recent(key, now), now]),
  };
}
