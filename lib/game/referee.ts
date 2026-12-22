import type { BuzzRec } from './engine';

/**
 * The buzz referee: puts the presses in order, fairly, whatever each phone's network is like.
 *
 *  1. CREDIT. Every phone keeps its clock synced to the server (lib/clock.ts) and sends the moment the finger
 *     touched the glass, in server time (`claimed`). The server notes when it arrived (`recvAt`). The claim is
 *     credited within the phone's ALLOWANCE A: never after it arrived, never before the buttons lit, never
 *     earlier than recvAt − A. A comes from the phone's round trip as measured BY THE SERVER (WebSocket
 *     ping/pong, answered by the phone's browser itself), so a phone cannot talk its way into extra time.
 *
 *  2. EVERYONE PRESSES FREELY. The first press gives the other teams a few more seconds (the rules' othersSec);
 *     nobody is locked by it. Pressing ends at C: those seconds, or the end of the clock.
 *
 *  3. THE LIST IS FINAL at  T = C + the largest allowance among phones that have not pressed (at once, when
 *     every team has pressed). A buzz arriving after T is credited at ≥ arrival − A > C: after pressing ended.
 *     So no message still on its way can ever change the order 1-2-3-4 once it is on the projector.
 *
 * Proved by the property tests (referee.test.ts) and the network simulation (referee.sim.test.ts):
 *   a press that reaches the server within its allowance is credited within its clock-sync error of the true
 *   moment, so two presses further apart than the two phones' sync errors are always in the right order.
 */

/** Allowance tuning (picked by the network simulation; see scripts/race-lab.ts). */
export const ALLOW = { k: 2, base: 150, min: 250, max: 1000, unknown: 700, margin: 200, minLagged: 150, minLags: 4 };

/**
 * How long a press may take to reach the server.
 *  CAP from the round trip measured BY THE SERVER (highest of recent WebSocket pings): a phone cannot fake it.
 *  TIGHTER from the phone's own recent deliveries: every sync ping carries the phone's server-time estimate, so
 *  the server sees each ping's real lag (arrival − stamp). Highest recent lag + margin, never above the cap:
 *  an honest phone gets a fair, short wait; a hacked phone can never gain more than the cap.
 */
export function allowance(rtt: number | null | undefined, lags?: readonly number[] | null): number {
  const cap = rtt === null || rtt === undefined || !Number.isFinite(rtt) || rtt < 0 ? ALLOW.unknown : Math.min(ALLOW.max, Math.max(ALLOW.min, rtt * ALLOW.k + ALLOW.base));
  if (!lags || lags.length < ALLOW.minLags) return Math.round(cap);
  const lagged = Math.max(ALLOW.minLagged, Math.max(...lags) + ALLOW.margin);
  return Math.round(Math.min(cap, lagged));
}

/** The press time the server credits: within [recvAt − allow, recvAt], and never before the buttons lit. */
export function creditPress(claimed: number, recvAt: number, armAt: number, allow: number): number {
  let t = Number.isFinite(claimed) ? Math.min(claimed, recvAt) : recvAt;
  t = Math.max(t, recvAt - allow);
  return Math.max(t, armAt);
}

/** Earliest press wins; same instant: earliest arrival; then team order (stable, never random). */
export function rank(buzzes: BuzzRec[], teamOrder: string[] = []): BuzzRec[] {
  const pos = (t: string) => {
    const i = teamOrder.indexOf(t);
    return i < 0 ? 99 : i;
  };
  return buzzes.slice().sort((a, b) => a.pressAt - b.pressAt || a.recvAt - b.recvAt || pos(a.team) - pos(b.team) || (a.team < b.team ? -1 : a.team > b.team ? 1 : 0));
}

/**
 * When the list is final. `closeAt`: when pressing ends; `pending`: how many teams that may press have not;
 * `waiting`: the current allowances of their connected phones.
 */
export function finalAt(closeAt: number, pending: number, waiting: readonly number[]): number {
  return pending === 0 ? -Infinity : closeAt + Math.max(0, ...waiting);
}
