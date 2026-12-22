import { ClockSync } from '../clock';
import type { BuzzRec } from './engine';
import { allowance as defaultAllowance, creditPress, finalAt, rank } from './referee';

/**
 * The buzzer lab: a network + phone + clock model that runs the REAL referee and the REAL clock-sync code
 * against races where the true press times are known, then explains every decision.
 *
 * Model (per message, per direction): base delay + exponential jitter + occasional spikes (Wi-Fi retries,
 * power save) + TCP loss with a retransmit timeout + optional bufferbloat (a queue that fills and drains).
 * Each phone has its own clock (offset, drift, optional jump or sleep), a busy main thread (touch → send), and
 * may cheat, lose its network for a moment, or join late. The server is the time reference.
 */

export type Rng = () => number;

export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const uni = (r: Rng, a: number, b: number) => a + r() * (b - a);
export const expo = (r: Rng, mean: number) => (mean > 0 ? -Math.log(1 - r()) * mean : 0);
export const gauss = (r: Rng) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
export const pick = <T>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

export interface Link {
  /** base one-way delays, ms */
  up: number;
  down: number;
  /** mean extra delay per message (exponential), ms */
  jitter: number;
  /** chance of a spike, and its size */
  spikeP: number;
  spike: [number, number];
  /** chance a message's packet is lost (TCP retransmits after a timeout) */
  lossP: number;
  /** bufferbloat: a queue that swings between 0 and `bloat` ms */
  bloat?: number;
  bloatPeriod?: number;
  bloatPhase?: number;
}

export function oneWay(L: Link, dir: 'up' | 'down', t: number, r: Rng): number {
  let d = (dir === 'up' ? L.up : L.down) + expo(r, L.jitter);
  if (L.bloat) d += L.bloat * (0.5 + 0.5 * Math.sin((2 * Math.PI * t) / (L.bloatPeriod ?? 20_000) + (L.bloatPhase ?? 0)));
  if (r() < L.spikeP) d += uni(r, L.spike[0], L.spike[1]);
  if (r() < L.lossP) {
    const rto = Math.max(200, 2 * (L.up + L.down));
    d += rto;
    if (r() < L.lossP) d += 2 * rto;
  }
  return d;
}

export interface PhoneSim {
  team: string;
  link: Link;
  /** local clock − true clock, ms */
  skew: number;
  driftPpm: number;
  /** the local clock jumps by `by` ms at true time `at` (NTP step, sleep) */
  jump?: { at: number; by: number };
  /** touch event → message sent (busy main thread), ms range */
  handler: [number, number];
  /** true time the socket opened */
  connectedAt: number;
  /** backdates every claim to the moment the lights came on */
  cheat?: boolean;
  /** a network blip: nothing gets through in [from, to] (TCP delivers it afterwards) */
  blip?: { from: number; to: number };
  /** true moment the touch registered (absolute ms), or null: this team does not press */
  press: number | null;
}

export interface RaceSetup {
  tGo: number;
  /** ms of buzz time */
  remaining: number;
  phones: PhoneSim[];
}

export type Cause = 'ok' | 'sync' | 'network' | 'blip' | 'clock-fault' | 'cheat' | 'dark' | 'deadline' | 'other';

export interface PhoneTrace {
  team: string;
  sent: boolean;
  dark: boolean;
  claimed: number | null;
  recv: number | null;
  syncErr: number | null; // estimate − truth at the press
  syncBound: number | null; // the guaranteed bound at the press
  rttHi: number | null;
  allowance: number;
  credited: number | null;
  beyondAllowance: boolean;
  afterDecision: boolean;
}

export interface RaceResult {
  truth: string[]; // earliest real press(es) before the deadline; several if exactly tied
  gap: number | null; // truth's lead over the next real press
  decidable: boolean; // the lead is bigger than the clocks can blur (no referee could do better)
  winner: string | null;
  legacy: string | null;
  firstArrival: string | null;
  wait: number | null; // how long the list waits for slow phones after pressing has ended, ms
  pairs: number; // pairs of teams on the list more than 30 ms apart
  pairsRight: number; // … that are in the true order
  legacyWait: number | null;
  cause: Cause;
  finalityBreaks: number; // late buzzes that would have beaten the decision: must always be 0
  boundBreaks: number; // honest phones whose real sync error exceeded the guaranteed bound
  violations: number; // honest presses delivered later than their allowance
  honestClaims: number;
  traces: PhoneTrace[];
}

export interface SimOptions {
  allowanceFn?: (rtt: number | null, lags?: readonly number[] | null) => number;
  armDelay?: number;
  /** How long the other teams may still press after the first press. */
  othersMs?: number;
}

const BURST = [0, 120, 240, 360, 480, 700];

function localTime(p: PhoneSim, t: number, ref: number): number {
  return t + p.skew + p.driftPpm * 1e-6 * (t - ref) + (p.jump && t >= p.jump.at ? p.jump.by : 0);
}

function inBlip(p: PhoneSim, t: number) {
  return !!p.blip && t >= p.blip.from && t < p.blip.to;
}

/** Delivery of a message sent at true time t, honouring a blip (TCP holds it until the network is back). */
function deliver(p: PhoneSim, dir: 'up' | 'down', t: number, r: Rng): number {
  const start = inBlip(p, t) ? p.blip!.to : t;
  return start + oneWay(p.link, dir, start, r);
}

/** The previous judging (before this work), for comparison: best-RTT sample, fixed window after first arrival. */
const legacyAllowance = (rtt: number | null) => (rtt === null ? 600 : Math.min(800, Math.max(250, rtt * 2 + 200)));
const legacyWindow = (rtts: (number | null)[]) => {
  const known = rtts.filter((x): x is number => typeof x === 'number');
  const oneWay = known.length ? Math.max(...known) / 2 : 150;
  return Math.round(Math.min(450, Math.max(120, oneWay * 1.5 + 60)));
};

export function runRace(setup: RaceSetup, r: Rng, opts: SimOptions = {}): RaceResult {
  const allowFn = opts.allowanceFn ?? defaultAllowance;
  const { tGo, remaining, phones } = setup;
  const armAt = tGo + (opts.armDelay ?? 700);
  const endsAt = armAt + remaining;
  const order = phones.map((p) => p.team);

  interface Claim { team: string; claimed: number; legacyClaimed: number; recv: number; rttHi: number | null; cheat: boolean; trace: PhoneTrace }
  interface Lag { s: number; lag: number }
  const claims: Claim[] = [];
  const traces: PhoneTrace[] = [];
  const rttHiOf = new Map<string, number | null>();
  const lagsOf = new Map<string, Lag[]>();
  let boundBreaks = 0;

  for (const p of phones) {
    // Server-measured round trips: a WebSocket ping every 3 s, answered by the phone's browser.
    const rtts: number[] = [];
    for (let k = 5; k >= 0; k--) {
      const t = tGo - 1500 - k * 3000;
      if (t < p.connectedAt + 50) continue;
      const atPhone = deliver(p, 'down', t, r);
      const back = deliver(p, 'up', atPhone, r);
      rtts.push(back - t);
    }
    const last = rtts.slice(-5);
    const rttHi = last.length ? Math.max(...last) : null;
    rttHiOf.set(p.team, rttHi);

    // Clock sync: a burst when the socket opens (and after a blip), then a ping every 4 s. Each ping carries the
    // phone's current server-time estimate, so the server learns the phone's real delivery lag.
    const sends: number[] = BURST.map((d) => p.connectedAt + d);
    const horizon = Math.max(endsAt + 3000, (p.press ?? 0) + 1);
    for (let t = p.connectedAt + 4000; t < horizon; t += 4000) sends.push(t);
    if (p.blip) sends.push(...BURST.map((d) => p.blip!.to + d));
    sends.sort((a, b) => a - b);
    const raw = sends
      .filter((t) => !inBlip(p, t))
      .map((t) => {
        const atServer = deliver(p, 'up', t, r);
        const back = deliver(p, 'down', atServer, r);
        return { t, c: localTime(p, t, tGo), s: atServer, r: localTime(p, back, tGo), arrive: back };
      });
    const byArrival = raw.slice().sort((a, b) => a.arrive - b.arrive);

    const sync = new ClockSync();
    const legacy: { rtt: number; offset: number }[] = [];
    const lags: Lag[] = [];
    let ai = 0;
    const feed = (until: number) => {
      while (ai < byArrival.length && byArrival[ai].arrive <= until) {
        const x = byArrival[ai++];
        sync.add(x.c, x.s, x.r);
        const rtt = Math.max(0, x.r - x.c);
        legacy.push({ rtt, offset: x.s + rtt / 2 - x.r });
      }
    };
    for (const x of raw) {
      feed(x.t);
      if (sync.ready) lags.push({ s: x.s, lag: x.s - (x.c + sync.offset) });
    }
    lagsOf.set(p.team, lags);

    const trace: PhoneTrace = { team: p.team, sent: false, dark: false, claimed: null, recv: null, syncErr: null, syncBound: null, rttHi, allowance: 0, credited: null, beyondAllowance: false, afterDecision: false };
    traces.push(trace);
    if (p.press === null) continue;
    const P = p.press;

    // Rebuild the sync state as it stood at the press.
    sync.clear();
    legacy.length = 0;
    ai = 0;
    feed(P);
    const est = localTime(p, P, tGo) + sync.offset;
    trace.syncErr = est - P;
    trace.syncBound = sync.error;
    if (!p.jump && Math.abs(p.driftPpm) <= 100 && Math.abs(est - P) > sync.error + 1e-6) boundBreaks++;

    // The phone lights only once it knows the arm time and its clock says the lights are on.
    const viewAt = deliver(p, 'down', tGo, r);
    // (It keeps taking presses a little past its own deadline: the server's clock is the official one.)
    if (P < viewAt || est < armAt || est >= endsAt + 250 || !sync.ready) {
      trace.dark = true;
      continue;
    }
    const h = uni(r, p.handler[0], p.handler[1]);
    const recentLegacy = legacy.slice(-10);
    const bestLegacy = recentLegacy.reduce((a, b) => (b.rtt < a.rtt ? b : a), recentLegacy[0]);
    const legacyClaimed = p.cheat ? armAt : localTime(p, P + h, tGo) + (bestLegacy?.offset ?? 0); // old: clock read in the handler
    const sendAt = P + h;
    const recv = deliver(p, 'up', sendAt, r);
    const claimed = p.cheat ? armAt : est; // new: the touch event's own timestamp
    trace.sent = true;
    trace.claimed = claimed;
    trace.recv = recv;
    claims.push({ team: p.team, claimed, legacyClaimed, recv, rttHi, cheat: !!p.cheat, trace });
  }

  claims.sort((a, b) => a.recv - b.recv);

  // The server's view of each phone's allowance at time t: its round trip, and the lags of the last 12 pings.
  const allowAt = (team: string, t: number) =>
    allowFn(
      rttHiOf.get(team) ?? null,
      (lagsOf.get(team) ?? []).filter((l) => l.s <= t).slice(-12).map((l) => l.lag),
    );

  // ---- the real list rule, fed in arrival order, closing at the moment the hub's timer would fire
  const recs: BuzzRec[] = [];
  const closeAt = () => (recs.length ? Math.min(endsAt, Math.min(...recs.map((x) => x.pressAt)) + (opts.othersMs ?? 10_000)) : endsAt);
  const listAt = (t: number) => {
    const left = phones.filter((p) => !recs.some((x) => x.team === p.team));
    return finalAt(closeAt(), left.length, left.filter((p) => p.connectedAt <= t).map((p) => allowAt(p.team, t)));
  };
  // Like the hub's timer: when it fires, the phones' current allowances are checked again, and if one has grown
  // meanwhile the list waits for it.
  const settle = (t: number) => {
    let d = listAt(t);
    for (let k = 0; k < 40 && Number.isFinite(d); k++) {
      const again = listAt(d);
      if (again <= d) break;
      d = again;
    }
    return d;
  };
  let D = Infinity;
  for (const c of claims) {
    D = settle(c.recv);
    if (c.recv > D) break;
    const pressAt = creditPress(c.claimed, c.recv, armAt, allowAt(c.team, c.recv));
    if (pressAt <= closeAt()) {
      recs.push({ team: c.team, pressAt, recvAt: c.recv, rtt: c.rttHi });
      c.trace.credited = pressAt;
    }
    // Every team has pressed: the list goes up with this very message.
    D = recs.length === phones.length ? c.recv : settle(c.recv);
  }
  const ranked: BuzzRec[] = rank(recs, order);
  const winner = ranked[0]?.team ?? null;
  // The whole order, not just the first place: every two teams more than 30 ms apart.
  const truePress = (t: string) => phones.find((p) => p.team === t)!.press!;
  let pairs = 0;
  let pairsRight = 0;
  ranked.forEach((x, i) => ranked.slice(i + 1).forEach((y) => {
    if (Math.abs(truePress(x.team) - truePress(y.team)) <= 30) return;
    pairs++;
    if (truePress(x.team) < truePress(y.team)) pairsRight++;
  }));

  // Finality: no buzz that arrived after the decision could have beaten it.
  let finalityBreaks = 0;
  let violations = 0;
  let honestClaims = 0;
  for (const c of claims) {
    // Once the list is up, what counts is what the server knew when it put it up.
    const A = allowAt(c.team, Math.min(c.recv, D));
    c.trace.allowance = A;
    if (!c.cheat) {
      honestClaims++;
      if (c.claimed < c.recv - A) {
        violations++;
        c.trace.beyondAllowance = true;
      }
    } else if (truePress(c.team) < c.recv - A) c.trace.beyondAllowance = true; // a hacked phone's message can be late too
    // (A press on the list is not late, even if accepting it let the list go up at once.)
    if (c.recv > D && !recs.some((x) => x.team === c.team)) {
      c.trace.afterDecision = true;
      const credit = creditPress(c.claimed, c.recv, armAt, A);
      if (credit <= closeAt()) finalityBreaks++; // it would have had a place on a list that is already up
    }
  }

  // ---- the previous algorithm, same messages
  let legacyWinner: string | null = null;
  let legacyWait: number | null = null;
  if (claims.length) {
    const w = legacyWindow([...rttHiOf.values()]);
    const first = claims[0].recv;
    const inWin = claims.filter((c) => c.recv <= first + w);
    const recs = inWin
      .map((c) => {
        let t = Math.min(c.legacyClaimed, c.recv);
        t = Math.max(t, c.recv - legacyAllowance(c.rttHi));
        t = Math.max(t, armAt);
        return { team: c.team, pressAt: t, recvAt: c.recv, rtt: c.rttHi };
      })
      .filter((x) => x.pressAt <= endsAt);
    legacyWinner = rank(recs, order)[0]?.team ?? null;
    legacyWait = w;
  }
  const firstArrival = claims.find((c) => creditPress(c.claimed, c.recv, armAt, allowAt(c.team, c.recv)) <= endsAt)?.team ?? null;

  // ---- the truth, and an explanation for every decision that differs from it
  const real = phones.filter((p) => p.press !== null && p.press <= endsAt).sort((a, b) => a.press! - b.press!);
  const truth = real.length ? real.filter((p) => p.press === real[0].press).map((p) => p.team) : [];
  const nextReal = real.find((p) => p.press! > real[0].press!);
  const gap = real.length ? (nextReal ? nextReal.press! - real[0].press! : Infinity) : null;

  // Decidable: the true leader's lead beats every rival's clock disagreement (the proof's condition).
  let decidable = false;
  if (truth.length === 1) {
    const T = traces.find((t) => t.team === truth[0])!;
    const Tp = phones.find((p) => p.team === truth[0])!;
    decidable = T.syncErr !== null && phones.every((p) => {
      if (p.team === Tp.team || p.press === null) return true;
      const X = traces.find((t) => t.team === p.team)!;
      if (X.syncErr === null) return true;
      const d = X.recv !== null ? X.recv - p.press : Infinity;
      return p.press - Tp.press! > T.syncErr! - Math.min(X.syncErr, d);
    });
  }

  let cause: Cause = 'ok';
  const correct = truth.length ? winner !== null && truth.includes(winner) : winner === null;
  if (!correct) {
    const T = truth.length ? traces.find((t) => t.team === truth[0])! : null;
    const W = winner ? traces.find((t) => t.team === winner)! : null;
    const Wp = winner ? phones.find((p) => p.team === winner)! : null;
    const Tp = T ? phones.find((p) => p.team === T.team)! : null;
    const fault = (p: PhoneSim | null) => !!p && (!!p.jump || Math.abs(p.driftPpm) > 100);
    const lostToLateness = !!T && T.sent && (T.beyondAllowance || (T.afterDecision && T.claimed !== null && ranked[0] !== undefined && T.claimed <= ranked[0].pressAt));
    if (Wp?.cheat) cause = 'cheat';
    else if (T && T.dark) cause = fault(Tp) ? 'clock-fault' : Tp!.press! + (T.syncErr ?? 0) >= endsAt ? 'deadline' : 'dark';
    else if (lostToLateness) cause = Tp?.blip ? 'blip' : 'network';
    else if (fault(Tp) || fault(Wp)) cause = 'clock-fault';
    else if (T && T.sent && T.credited === null && !T.afterDecision) cause = 'deadline'; // refused: credited past the deadline, within its clock error
    else if (!T && W) cause = 'deadline'; // a press just after the deadline, credited just before it
    else if (T && W && Tp && Wp && T.syncErr !== null && W.syncErr !== null && W.recv !== null) {
      // Proof obligation: W can only beat an earlier, in-time press T if  lead ≤ eT − min(eW, dW)
      // (eX = phone X's clock error at its press, dW = W's delivery time). Anything else is a referee bug.
      const lead = Wp.press! - Tp.press!;
      cause = lead <= T.syncErr - Math.min(W.syncErr, W.recv - Wp.press!) + 1e-6 ? 'sync' : 'other';
    } else cause = 'other';
  }

  return {
    truth,
    gap,
    decidable,
    winner,
    legacy: legacyWinner,
    firstArrival,
    wait: recs.length ? Math.max(0, D - closeAt()) : null,
    pairs,
    pairsRight,
    legacyWait,
    cause,
    finalityBreaks,
    boundBreaks,
    violations,
    honestClaims,
    traces,
  };
}

/* ====================================================================== scenarios */

export interface Access {
  up: [number, number];
  down: [number, number];
  jitter: number;
  spikeP: number;
  spike: [number, number];
  lossP: number;
}
const WIFI: Access = { up: [2, 8], down: [2, 8], jitter: 3, spikeP: 0.01, spike: [15, 80], lossP: 0.001 };
const WIFI_BUSY: Access = { up: [5, 20], down: [5, 20], jitter: 12, spikeP: 0.06, spike: [40, 300], lossP: 0.01 };
const LTE: Access = { up: [20, 60], down: [15, 45], jitter: 15, spikeP: 0.03, spike: [40, 200], lossP: 0.005 };
const LTE_BAD: Access = { up: [70, 180], down: [50, 140], jitter: 40, spikeP: 0.08, spike: [80, 400], lossP: 0.02 };

/** The internet between the venue and the server: shared by phones on the same network. */
interface Wan {
  rtt: [number, number];
  /** share of the round trip on the way up (0.5 = symmetric) */
  upShare: [number, number];
}
const LOCAL_SERVER: Wan = { rtt: [2, 12], upShare: [0.45, 0.55] };
const FAR_SERVER: Wan = { rtt: [220, 360], upShare: [0.4, 0.6] }; // the venue → mpanchal.com (measured 0.26–0.40 s connects)

function link(r: Rng, a: Access, wanUp: number, wanDown: number): Link {
  return { up: wanUp + uni(r, ...a.up), down: wanDown + uni(r, ...a.down), jitter: a.jitter, spikeP: a.spikeP, spike: a.spike, lossP: a.lossP };
}

export interface Scenario {
  id: string;
  title: string;
  build: (r: Rng) => RaceSetup;
}

const TEAMS = ['SC', 'TT', 'GR', 'DD'];
const T_GO = 10_000_000;

type PressMode = 'spread' | 'close' | 'photo' | 'tie' | 'deadline';
function presses(r: Rng, mode: PressMode, armAt: number, remaining: number): (number | null)[] {
  const n = TEAMS.length;
  if (mode === 'spread') return TEAMS.map(() => (r() < 0.75 ? armAt + uni(r, 700, Math.min(remaining, 12_000)) : null));
  if (mode === 'close') {
    const base = armAt + uni(r, 900, Math.min(remaining - 500, 9000));
    return TEAMS.map(() => (r() < 0.85 ? base + Math.abs(gauss(r)) * 120 : null));
  }
  if (mode === 'photo') {
    const base = armAt + uni(r, 900, Math.min(remaining - 500, 9000));
    return TEAMS.map(() => base + uni(r, 0, 40));
  }
  if (mode === 'tie') {
    const base = armAt + uni(r, 900, Math.min(remaining - 500, 9000));
    const a = Math.floor(r() * n);
    const b = (a + 1 + Math.floor(r() * (n - 1))) % n;
    return TEAMS.map((_, i) => (i === a || i === b ? base : r() < 0.5 ? base + uni(r, 1, 400) : null));
  }
  // deadline: buzzer-beaters around the end of the clock
  const endsAt = armAt + remaining;
  return TEAMS.map(() => (r() < 0.8 ? endsAt + uni(r, -250, 120) : null));
}

interface Recipe {
  wan: Wan | 'per-phone';
  access: (r: Rng, i: number) => Access;
  mode: (r: Rng) => PressMode;
  tweak?: (p: PhoneSim, i: number, r: Rng, setup: RaceSetup) => void;
}

function make(recipe: Recipe): (r: Rng) => RaceSetup {
  return (r) => {
    const remaining = pick(r, [10_000, 20_000, 20_000, 35_000]);
    const armAt = T_GO + 700;
    const mode = recipe.mode(r);
    const ps: (number | null)[] = presses(r, mode, armAt, remaining);
    if (!ps.some((x) => x !== null)) ps[Math.floor(r() * ps.length)] = armAt + uni(r, 800, 5000);
    const shared = recipe.wan === 'per-phone' ? null : recipe.wan;
    const wRtt = shared ? uni(r, ...shared.rtt) : 0;
    const wUp = shared ? wRtt * uni(r, ...shared.upShare) : 0;
    const setup: RaceSetup = { tGo: T_GO, remaining, phones: [] };
    TEAMS.forEach((team, i) => {
      let up = wUp;
      let down = wRtt - wUp;
      if (!shared) {
        // each phone on its own route (different carriers): its own round trip and asymmetry
        const rt = uni(r, 60, 360);
        up = rt * uni(r, 0.2, 0.8);
        down = rt - up;
      }
      const p: PhoneSim = {
        team,
        link: link(r, recipe.access(r, i), up, down),
        skew: uni(r, -3_600_000, 3_600_000),
        driftPpm: uni(r, -50, 50),
        handler: [0, 30],
        connectedAt: T_GO - uni(r, 15_000, 120_000),
        press: ps[i],
      };
      recipe.tweak?.(p, i, r, setup);
      setup.phones.push(p);
    });
    return setup;
  };
}

const anyMode = (r: Rng): PressMode => pick(r, ['spread', 'spread', 'close', 'close', 'photo', 'tie', 'deadline'] as const);

export const SCENARIOS: Scenario[] = [
  { id: 'wifi-local', title: 'Office Wi-Fi, server in the building', build: make({ wan: LOCAL_SERVER, access: () => WIFI, mode: anyMode }) },
  { id: 'wifi-far', title: 'Office Wi-Fi, server far away (your setup)', build: make({ wan: FAR_SERVER, access: () => WIFI, mode: anyMode }) },
  { id: 'mixed', title: '2 phones on Wi-Fi, 2 on 4G', build: make({ wan: FAR_SERVER, access: (_r, i) => (i < 2 ? WIFI : LTE), mode: anyMode }) },
  { id: 'lte-bad', title: 'All phones on poor 4G', build: make({ wan: FAR_SERVER, access: () => LTE_BAD, mode: anyMode }) },
  { id: 'asymmetric', title: 'Every phone on its own lopsided route', build: make({ wan: 'per-phone', access: () => LTE, mode: anyMode }) },
  { id: 'busy-wifi', title: 'Crowded Wi-Fi: spikes up to 0.3 s', build: make({ wan: FAR_SERVER, access: () => WIFI_BUSY, mode: anyMode }) },
  { id: 'loss', title: '5% packet loss (TCP retransmits)', build: make({ wan: FAR_SERVER, access: () => ({ ...WIFI, lossP: 0.05 }), mode: anyMode }) },
  {
    id: 'bloat',
    title: 'Someone streaming video: a queue swinging 0–400 ms',
    build: make({ wan: FAR_SERVER, access: () => WIFI, mode: anyMode, tweak: (p, i, r) => { if (i === 0) Object.assign(p.link, { bloat: 400, bloatPeriod: uni(r, 8000, 30_000), bloatPhase: uni(r, 0, 6.3) }); } }),
  },
  { id: 'photo', title: 'Photo finishes: all 4 press within 40 ms', build: make({ wan: FAR_SERVER, access: () => WIFI, mode: () => 'photo' }) },
  { id: 'tie', title: 'Exact ties (same millisecond)', build: make({ wan: FAR_SERVER, access: () => WIFI, mode: () => 'tie' }) },
  { id: 'deadline', title: 'Buzzer-beaters at the last moment', build: make({ wan: FAR_SERVER, access: (_r, i) => (i % 2 ? LTE : WIFI), mode: () => 'deadline' }) },
  { id: 'busy-phone', title: 'Busy phones: 0–250 ms before the tap is handled', build: make({ wan: FAR_SERVER, access: () => WIFI, mode: anyMode, tweak: (p) => { p.handler = [0, 250]; } }) },
  { id: 'drift', title: 'Bad phone clocks: 200 ppm drift', build: make({ wan: FAR_SERVER, access: () => WIFI, mode: anyMode, tweak: (p, _i, r) => { p.driftPpm = pick(r, [-200, 200]); } }) },
  {
    id: 'jump',
    title: 'A phone clock jumps 1–5 s (sleep, time change)',
    build: make({ wan: FAR_SERVER, access: () => WIFI, mode: anyMode, tweak: (p, i, r, s) => { if (i === 0) p.jump = { at: s.tGo + uni(r, -9000, 4000), by: pick(r, [-1, 1]) * uni(r, 1000, 5000) }; } }),
  },
  { id: 'late-join', title: 'A phone joined 0.3–3 s before the name', build: make({ wan: FAR_SERVER, access: () => WIFI, mode: anyMode, tweak: (p, i, r, s) => { if (i === 0) p.connectedAt = s.tGo - uni(r, 300, 3000); } }) },
  {
    id: 'blip',
    title: 'A phone loses Wi-Fi for 0.5–3 s around its press',
    build: make({ wan: FAR_SERVER, access: () => WIFI, mode: anyMode, tweak: (p, i, r) => { if (i === 0 && p.press !== null) { const from = p.press - uni(r, 0, 800); p.blip = { from, to: from + uni(r, 500, 3000) }; } } }),
  },
  { id: 'cheat', title: 'A hacked phone backdates every press', build: make({ wan: FAR_SERVER, access: () => WIFI, mode: anyMode, tweak: (p, i) => { if (i === 0) p.cheat = true; } }) },
  {
    id: 'chaos',
    title: 'Chaos: everything at once',
    build: make({
      wan: 'per-phone',
      access: (r) => pick(r, [WIFI, WIFI_BUSY, LTE, LTE_BAD]),
      mode: anyMode,
      tweak: (p, _i, r, s) => {
        if (r() < 0.3) p.handler = [0, 200];
        if (r() < 0.15) p.driftPpm = pick(r, [-150, 150]);
        if (r() < 0.2) Object.assign(p.link, { bloat: uni(r, 50, 300), bloatPeriod: uni(r, 8000, 30_000), bloatPhase: uni(r, 0, 6.3) });
        if (r() < 0.1) p.connectedAt = s.tGo - uni(r, 300, 3000);
      },
    }),
  },
];

/* ====================================================================== running and summarising */

export interface Summary {
  id: string;
  title: string;
  races: number;
  correct: number;
  wrong: Record<Cause, number>;
  legacyCorrect: number;
  firstArrivalCorrect: number;
  decidable: number; // races where the true lead was bigger than the two phones' real clock errors
  decidableCorrect: number;
  gap10: [number, number]; // [correct, total] when the true lead > 10 ms
  gap30: [number, number];
  order30: [number, number]; // the whole list: [right, total] pairs of teams more than 30 ms apart
  waitP50: number;
  waitP95: number;
  waitMax: number;
  legacyWaitP95: number;
  finalityBreaks: number;
  boundBreaks: number;
  violations: number;
  honestClaims: number;
  syncErrP50: number;
  syncErrP95: number;
}

const pct = (xs: number[], q: number) => {
  if (!xs.length) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

export function runScenario(sc: Scenario, races: number, seed: number, opts: SimOptions = {}): Summary {
  const r = makeRng(seed);
  const wrong: Record<Cause, number> = { ok: 0, sync: 0, network: 0, blip: 0, 'clock-fault': 0, cheat: 0, dark: 0, deadline: 0, other: 0 };
  const waits: number[] = [];
  const lwaits: number[] = [];
  const errs: number[] = [];
  const s: Summary = {
    id: sc.id, title: sc.title, races, correct: 0, wrong, legacyCorrect: 0, firstArrivalCorrect: 0, decidable: 0, decidableCorrect: 0,
    gap10: [0, 0], gap30: [0, 0], order30: [0, 0], waitP50: 0, waitP95: 0, waitMax: 0, legacyWaitP95: 0, finalityBreaks: 0, boundBreaks: 0, violations: 0, honestClaims: 0, syncErrP50: 0, syncErrP95: 0,
  };
  for (let i = 0; i < races; i++) {
    const res = runRace(sc.build(r), r, opts);
    const ok = res.truth.length ? res.winner !== null && res.truth.includes(res.winner) : res.winner === null;
    if (ok) s.correct++;
    else wrong[res.cause]++;
    if (res.truth.length ? res.legacy !== null && res.truth.includes(res.legacy) : res.legacy === null) s.legacyCorrect++;
    if (res.truth.length ? res.firstArrival !== null && res.truth.includes(res.firstArrival) : res.firstArrival === null) s.firstArrivalCorrect++;
    if (res.gap !== null && res.gap !== Infinity) {
      if (res.gap > 10) {
        s.gap10[1]++;
        if (ok) s.gap10[0]++;
      }
      if (res.gap > 30) {
        s.gap30[1]++;
        if (ok) s.gap30[0]++;
      }
    }
    // Decidable: the lead beats the clocks' blur, and nothing physical (late network, faulty clock, cheat) in the way.
    // (A buzzer-beater within its own clock error of the deadline is a coin flip, like at any real buzzer.)
    if (res.decidable && !['network', 'blip', 'clock-fault', 'cheat', 'dark', 'deadline'].includes(res.cause)) {
      s.decidable++;
      if (ok) s.decidableCorrect++;
    }
    if (res.wait !== null) waits.push(res.wait);
    if (res.legacyWait !== null) lwaits.push(res.legacyWait);
    for (const t of res.traces) if (t.syncErr !== null) errs.push(Math.abs(t.syncErr));
    s.finalityBreaks += res.finalityBreaks;
    s.order30[0] += res.pairsRight;
    s.order30[1] += res.pairs;
    s.boundBreaks += res.boundBreaks;
    s.violations += res.violations;
    s.honestClaims += res.honestClaims;
  }
  s.waitP50 = Math.round(pct(waits, 0.5));
  s.waitP95 = Math.round(pct(waits, 0.95));
  s.waitMax = Math.round(Math.max(0, ...waits));
  s.legacyWaitP95 = Math.round(pct(lwaits, 0.95));
  s.syncErrP50 = Math.round(pct(errs, 0.5) * 10) / 10;
  s.syncErrP95 = Math.round(pct(errs, 0.95) * 10) / 10;
  return s;
}
