/**
 * Clocks.
 *
 * SERVER: one steady clock for everything the hub times (lights, deadlines, buzz arrivals, pongs). It is the
 * process's monotonic clock anchored to wall time at start, so an NTP step on the server mid-show cannot move
 * a deadline or a buzz.
 *
 * PHONES and the PROJECTOR: `ClockSync` learns the server's clock from ping/pong samples. Each sample proves
 * the true offset (server − local) lies in an interval:
 *
 *     the server stamped `s` somewhere between our send `c` and our receive `r`, so  s − r  ≤  offset  ≤  s − c
 *
 * whatever the network did (slow, lopsided, jittery). Every sample's interval contains the truth, so their
 * INTERSECTION does too, and it narrows as samples come in. The estimate is its midpoint and the guaranteed
 * error is half its width. If samples stop agreeing (the phone's clock jumped, or it slept), the oldest are
 * dropped until they agree again. Old samples are widened by 100 ppm of their age for crystal drift.
 */

let source: () => number = () => Math.floor(performance.timeOrigin + performance.now());

/** Server time in ms (steady). */
export function now(): number {
  return source();
}

/** Tests only: drive the server clock from a fake. */
export function setClockSource(fn: () => number) {
  source = fn;
}

export interface SyncSample {
  /** local time the ping was sent */
  c: number;
  /** server time stamped on the pong */
  s: number;
  /** local time the pong arrived */
  r: number;
}

export const DRIFT = 1e-4; // 100 ppm: worse than any phone crystal
const KEEP = 16;
const MAX_AGE = 90_000;

export class ClockSync {
  private samples: SyncSample[] = [];
  private lo = -Infinity;
  private hi = Infinity;
  private bestRtt: number | null = null;
  /** How many times samples disagreed and history was dropped (clock jump or sleep). */
  resets = 0;

  /** Add a ping/pong sample. Returns true if the history had to be dropped (the local clock jumped). */
  add(c: number, s: number, r: number): boolean {
    if (!(Number.isFinite(c) && Number.isFinite(s) && Number.isFinite(r)) || r < c) return false;
    this.samples = [...this.samples, { c, s, r }].filter((x) => r - x.r <= MAX_AGE).slice(-KEEP);
    let dropped = false;
    while (!this.solve(r)) {
      this.samples = this.samples.slice(1);
      dropped = true;
    }
    if (dropped) this.resets++;
    return dropped;
  }

  /** Intersect every sample's interval (widened for drift since it was taken). False if they disagree. */
  private solve(t: number): boolean {
    let lo = -Infinity;
    let hi = Infinity;
    let best: number | null = null;
    for (const x of this.samples) {
      const grow = DRIFT * (t - x.c); // the offset may have drifted since the server stamped it (after c)
      lo = Math.max(lo, x.s - x.r - grow);
      hi = Math.min(hi, x.s - x.c + grow);
      const rtt = x.r - x.c;
      if (best === null || rtt < best) best = rtt;
    }
    if (lo > hi) return false;
    this.lo = lo;
    this.hi = hi;
    this.bestRtt = best;
    return true;
  }

  get ready(): boolean {
    return this.samples.length > 0;
  }
  /** server − local, in ms (0 until the first sample). */
  get offset(): number {
    return this.samples.length ? (this.lo + this.hi) / 2 : 0;
  }
  /** The most the offset can be wrong by, in ms (absent a clock jump since the last sample). */
  get error(): number {
    return this.samples.length ? (this.hi - this.lo) / 2 : Infinity;
  }
  get rtt(): number | null {
    return this.bestRtt;
  }
  get count(): number {
    return this.samples.length;
  }
  clear() {
    this.samples = [];
    this.lo = -Infinity;
    this.hi = Infinity;
    this.bestRtt = null;
  }
}
