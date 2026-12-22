import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pressingEndsAt } from './game/engine';
import { gauss, makeRng, pick, uni, type Link, type Rng } from './game/netsim';
import { creditPress } from './game/referee';
import type { HostView, PhoneView, ScreenView } from './protocol';
import * as store from './store';
import { Venue } from './testkit/venue';

/**
 * Thousands of names through the REAL hub (its load check, confirmed starts, timers, list rule, views and event
 * log), with phones on a simulated network running the real clock sync, and things going wrong on purpose.
 *   HUB_RACES=5000 npx vitest run lib/hub.sim.test.ts
 */
const RACES = Number(process.env.HUB_RACES ?? 500);

let R: Rng = makeRng(1);
const wifi = (wan: number, asym = 0.5): Link => ({ up: wan * asym + uni(R, 2, 8), down: wan * (1 - asym) + uni(R, 2, 8), jitter: 3, spikeP: 0.01, spike: [15, 80], lossP: 0.001 });
const lte = (wan: number): Link => ({ up: wan * 0.5 + uni(R, 20, 60), down: wan * 0.5 + uni(R, 15, 45), jitter: 15, spikeP: 0.03, spike: [40, 200], lossP: 0.005 });
const busy = (wan: number): Link => ({ up: wan * 0.5 + uni(R, 5, 20), down: wan * 0.5 + uni(R, 5, 20), jitter: 12, spikeP: 0.06, spike: [40, 300], lossP: 0.02 });
const steady = (oneWay: number): Link => ({ up: oneWay, down: oneWay, jitter: 2, spikeP: 0, spike: [0, 0], lossP: 0 });

const run = (ms: number) => vi.advanceTimersByTime(ms);
function until(cond: () => boolean, maxMs: number) {
  const end = Date.now() + maxMs;
  while (!cond() && Date.now() < end) {
    const before = Date.now();
    vi.advanceTimersToNextTimer();
    if (Date.now() === before) run(1);
  }
  return cond();
}
const screenOf = (v: Venue) => v.screen.view as ScreenView;
const hostOf = (v: Venue) => v.host.view as HostView;
const phoneOf = (v: Venue, t: string) => v.phones.find((p) => p.team === t)!.view as PhoneView;
const phase = (v: Venue) => v.state.cur?.phase as string | undefined;

/** Every buzzer passes the press test, so the first Go is allowed. */
function passTest(v: Venue) {
  v.cmd({ k: 'testStart' });
  run(1500);
  for (const p of v.phones) p.up({ t: 'test', at: p.est() });
  run(1500);
  v.cmd({ k: 'testStop' });
  run(500);
}
function ready(v: Venue, ms = 8000) {
  return until(() => v.hostView().ready.all, ms);
}

/**
 * Watches everything the server sends, from outside, and checks THE PROMISE:
 *   the question leaves the server only after every playing team's phone has answered "I have the start time",
 *   and before that time comes. Two exceptions, because the show never waits for a phone: one that is off, and
 *   one that did not answer for 2.5 s. And the answer itself never leaves before the reveal.
 */
function watchPromise(v: Venue, needed: () => string[]) {
  const bad: string[] = [];
  const offers = new Map<string, number>(); // start id → time
  const told = new Map<number, Set<string>>(); // start time → teams whose answer has ARRIVED
  let covered = true;
  let starts = 0;
  let without = 0;
  let firstOffer: number | null = null;
  const away = (team: string) => ['offline', 'no-phone', 'hidden', 'silent'].includes((v.hub as unknown as { phoneWhy(t: string): string | null }).phoneWhy(team) ?? '');
  v.onArrive = (from, m) => {
    if (m.t !== 'armed' || !from.team) return;
    const at = offers.get(m.id);
    if (at !== undefined) told.set(at, (told.get(at) ?? new Set()).add(from.team));
  };
  v.onSend = (to, data) => {
    const m = JSON.parse(data) as import('./protocol').ServerMsg;
    if (m.t === 'arm') {
      offers.set(m.id, m.armAt);
      firstOffer ??= Date.now();
    }
    if (m.t === 'disarm') firstOffer = null;
    if (to.role === 'host' || m.t !== 'view') return;
    const cur = v.state.cur;
    if (cur && cur.phase !== 'revealed' && (data.includes(cur.q.answer) || data.includes(cur.q.fact))) bad.push(`${to.role} got the answer in ${cur.phase}`);
    if (m.v.kind !== 'screen' || !m.v.game) return;
    const g = m.v.game;
    if (g.answer && g.phase !== 'revealed') bad.push('answer before it was shown');
    const question = g.text !== null;
    if (question && covered && g.phase === 'live') {
      starts++;
      const have = told.get(g.armAt!) ?? new Set();
      const missing = needed().filter((t) => !have.has(t) && !away(t));
      if (missing.length) {
        without++;
        if (Date.now() - (firstOffer ?? Date.now()) < 2500) bad.push(`question sent while ${missing.join(',')} had not confirmed`);
      }
      firstOffer = null;
      if (Date.now() >= g.armAt!) bad.push('question sent after the start time');
    }
    if (question && (g.phase === 'ready' || g.paused)) bad.push(`question sent while ${g.paused ? 'paused' : 'not started'}`);
    covered = !question;
  };
  return { bad, get starts() { return starts; }, get without() { return without; } };
}

describe('the real hub', () => {
  let errors: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.stubEnv('BUZZER_SESSION_SECRET', 'venue-test-secret-0123456789abcdefghijklmnop');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    expect(errors).not.toHaveBeenCalled();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    errors.mockRestore();
  });

  const venue = (seed: number, links: Link[], clocks = true) => {
    const r = makeRng(seed);
    R = r;
    const v = new Venue(r, { phoneLinks: links, clocks: clocks ? [0, 1, 2, 3].map(() => ({ skew: uni(r, -5000, 5000), driftPpm: uni(r, -50, 50) })) : undefined });
    run(16_000); // clocks sync, the server learns every ping
    return { v, r };
  };
  const goLive = (v: Venue) => {
    v.cmd({ k: 'next' });
    until(() => phase(v) === 'ready', 3000);
    expect(ready(v)).toBe(true);
    v.cmd({ k: 'go' });
    expect(until(() => phase(v) === 'live', 8000)).toBe(true);
    until(() => Date.now() >= v.state.cur!.armAt!, 5000);
  };

  /* ---------------------------------------------------------------- whole games, every list checked */

  for (const [i, [name, links]] of ([
    ['office Wi-Fi, far server (your setup)', () => [0, 1, 2, 3].map(() => wifi(300))],
    ['two on Wi-Fi, two on 4G', () => [wifi(300), wifi(300), lte(300), lte(300)]],
    ['crowded, lossy Wi-Fi', () => [0, 1, 2, 3].map(() => busy(300))],
  ] as [string, () => Link[]][]).entries()) {
    it(`${name}: ${RACES} questions, every team presses freely, every list in the true order`, () => {
      R = makeRng(500 + i);
      const { v, r } = venue(500 + i, links());
      passTest(v);
      const promise = watchPromise(v, () => (v.state.cur ? v.phones.map((p) => p.team!).filter((t) => !v.state.cur!.locked.includes(t)) : []));
      const t = { names: 0, pairs: 0, right: 0, first: 0, why: {} as Record<string, number>, late: 0, delays: [] as number[], noStart: 0 };
      let guard = 0;
      while (t.names < RACES && guard++ < RACES * 3) {
        const id = v.cmd({ k: 'next' });
        until(() => v.host.acks.has(id), 3000);
        if (/played/.test(v.host.acks.get(id)?.message ?? '')) {
          v.hub.switchShow(store.createShow(v.d, `Run ${guard}`));
          run(500);
          passTest(v);
          continue;
        }
        until(() => phase(v) === 'ready', 2000);
        if (!ready(v)) { t.noStart++; v.cmd({ k: 'go', force: true }); } else v.cmd({ k: 'go' });
        if (!until(() => phase(v) === 'live', 9000)) { t.noStart++; v.cmd({ k: 'go', force: true }); until(() => phase(v) === 'live', 9000); }
        const c0 = v.state.cur!;
        const armAt = c0.armAt!;
        t.names++;
        // True press times: some together, some far apart, some teams not at all.
        const mode = pick(r, ['spread', 'close', 'photo', 'spread'] as const);
        const base = armAt + uni(r, 900, 25_000);
        const truth = new Map<string, { P: number; err: number; claimed: number | null; recv: number | null }>();
        const before = v.onArrive!;
        v.onArrive = (from, m, at) => {
          before(from, m, at);
          const x = from.team ? truth.get(from.team) : undefined;
          if (m.t === 'buzz' && x && x.recv === null) Object.assign(x, { claimed: m.at, recv: at });
        };
        for (const p of v.phones) {
          if (r() < 0.2) continue;
          const P = mode === 'photo' ? base + uni(r, 0, 60) : mode === 'close' ? base + Math.abs(gauss(r)) * 400 : base + uni(r, 0, 14_000);
          setTimeout(() => {
            const est = p.est();
            if (p.press(uni(r, 0, 30)) !== null) truth.set(p.team!, { P: Date.now(), err: est - Date.now(), claimed: null, recv: null });
          }, Math.max(1, P - Date.now()));
        }
        let closeAt = Infinity;
        while (phase(v) === 'live' && Date.now() < armAt + 75_000) {
          closeAt = pressingEndsAt(v.state) ?? closeAt;
          vi.advanceTimersToNextTimer();
        }
        v.onArrive = before;
        expect(v.state.cur?.paused).toBe(false); // whatever the network does, no phone stops the clock
        const list = v.state.cur!.buzzes;
        const upAt = Date.now();
        run(2500); // stragglers
        // The list never changes once it is up.
        expect(v.state.cur!.buzzes).toEqual(list);
        if (phase(v) === 'buzzed') t.delays.push(list.length === 4 ? 0 : upAt - closeAt);
        for (const [team, x] of truth) if (!list.some((b) => b.team === team)) {
          if (x.recv === null || creditPress(x.claimed!, x.recv, armAt, v.allowance(team)) > closeAt) t.late++;
          else t.why.other = (t.why.other ?? 0) + 1;
        }
        list.forEach((a, k) => list.slice(k + 1).forEach((b) => {
          const x = truth.get(a.team)!;
          const y = truth.get(b.team)!;
          t.pairs++;
          if (x.P <= y.P) return void t.right++;
          // b really pressed first but is listed second: only clock blur or a message later than its allowance explains it.
          const lead = x.P - y.P;
          const why = y.claimed! < y.recv! - 1000 || b.claimedAt !== undefined ? 'network' : lead <= y.err - Math.min(x.err, x.recv! - x.P) + 1e-6 ? 'sync' : 'other';
          t.why[why] = (t.why[why] ?? 0) + 1;
        }));
        // The host asks down the list: sometimes wrong, until one is right or nobody is left.
        while (phase(v) === 'buzzed') {
          const on = v.state.cur!.winner!.team;
          const score = v.state.teams.find((x) => x.id === on)!.score;
          if (r() < 0.5) {
            v.cmd({ k: 'wrong' });
            run(700);
            expect(v.state.teams.find((x) => x.id === on)!.score).toBe(score - 1);
          } else {
            v.cmd({ k: 'correct' });
            run(700);
            expect(phase(v)).toBe('judged');
          }
        }
        v.cmd({ k: 'reveal' });
        until(() => phase(v) === 'revealed', 2000);
      }
      const d = t.delays.sort((a, b) => a - b);
      console.info(`[hub] ${name}: ${t.names} names, ${promise.starts} starts, list order ${t.right}/${t.pairs}, off ${JSON.stringify(t.why)}, too late ${t.late}, needed a forced start ${t.noStart}, started without a slow phone ${promise.without}, list delay p50 ${Math.round(d[d.length >> 1] ?? 0)} ms`);
      v.stop();
      expect(t.names).toBeGreaterThanOrEqual(RACES);
      expect(t.why.other ?? 0).toBe(0);
      expect(promise.bad).toEqual([]);
      expect(t.right / t.pairs).toBeGreaterThan(0.95);
    }, 600_000);
  }

  /* ---------------------------------------------------------------- starts with things going wrong */

  it(`${RACES * 4} starts with phones hidden, frozen, offline or on bad networks: only the projector can hold a start`, () => {
    R = makeRng(77);
    const { v, r } = venue(77, [busy(300), lte(300), wifi(300), busy(200)]);
    passTest(v);
    const promise = watchPromise(v, () => v.phones.map((p) => p.team!));
    const t = { tries: 0, started: 0, refused: 0, slowest: 0 };
    const odd: string[] = [];
    v.cmd({ k: 'next' });
    run(3000);
    while (t.tries < RACES * 4) {
      t.tries++;
      // Break something, at a random moment around Go.
      const p = pick(r, v.phones);
      const fault = pick(r, ['none', 'none', 'hide', 'freeze', 'drop', 'blip', 'screen'] as const);
      const when = uni(r, 0, 900);
      setTimeout(() => {
        if (fault === 'hide') p.hide();
        if (fault === 'freeze') p.frozen = true;
        if (fault === 'drop') p.disconnect();
        if (fault === 'blip') p.blipUntil = Date.now() + uni(r, 200, 4000);
        if (fault === 'screen') v.screen.hide();
      }, when);
      run(uni(r, 0, 900));
      const id = v.cmd({ k: 'go' });
      const asked = Date.now();
      until(() => v.host.acks.has(id) && !v.hostView().starting, 12_000);
      if (phase(v) === 'live') {
        t.started++;
        t.slowest = Math.max(t.slowest, Date.now() - asked);
      } else {
        t.refused++;
        if (fault !== 'screen') odd.push(`${fault}: ${v.host.acks.get(id)?.message}`);
      }
      run(1200);
      // Put it right again, and take the name back for the next try.
      if (fault === 'hide') p.show();
      if (fault === 'freeze') p.frozen = false;
      if (fault === 'drop' && !p.sock) p.connect();
      if (fault === 'screen') v.screen.show();
      run(300);
      if (phase(v) === 'live') v.cmd({ k: 'undo' });
      until(() => phase(v) === 'ready', 3000);
      if (phase(v) !== 'ready') { v.cmd({ k: 'undoTo', seq: (v.hub as unknown as { events: { seq: number; ev: { type: string } }[] }).events.findLast((e) => e.ev.type === 'LOAD')!.seq }); run(800); }
      ready(v, 12_000);
    }
    console.info(`[starts] ${JSON.stringify(t)}, question sent ${promise.starts} times, ${promise.without} without a phone that was there but did not answer`);
    v.stop();
    expect(promise.bad).toEqual([]);
    expect(promise.starts).toBe(t.started);
    expect(odd).toEqual([]);
    expect(t.slowest).toBeLessThan(7000);
    expect(t.started).toBeGreaterThan(RACES * 3);
    expect(t.refused).toBeGreaterThan(RACES / 8);
  }, 600_000);

  it('Go waits for the press test and the projector, but not for a phone that is hidden or frozen', () => {
    const { v } = venue(3, [0, 1, 2, 3].map(() => steady(60)));
    v.cmd({ k: 'next' });
    until(() => phase(v) === 'ready', 3000);
    ready(v);
    const ask = () => { const id = v.cmd({ k: 'go' }); run(400); return v.host.acks.get(id)!; };
    expect(ask()).toMatchObject({ ok: false, message: expect.stringContaining('Test all buzzers') });
    passTest(v);
    const gr = v.phones.find((p) => p.team === 'GR')!;
    gr.hide();
    run(300);
    expect(v.hostView().ready.teams.find((t) => t.team === 'GR')).toMatchObject({ ok: false, why: 'hidden' });
    expect(v.hostView().ready.teams.find((t) => t.team === 'GR')!.hold).toBe(false);
    gr.show();
    run(300);
    gr.frozen = true; // the connection still looks open, but nothing on the page runs
    run(4500);
    expect(v.hostView().ready.teams.find((t) => t.team === 'GR')).toMatchObject({ ok: false, why: 'silent', hold: false });
    v.screen.started = false;
    run(1500);
    expect(ask()).toMatchObject({ ok: false, message: expect.stringContaining('projector') });
    v.screen.started = true;
    run(1500);
    expect(v.hostView().ready.all).toBe(false); // Golden Rays' phone is still frozen
    expect(ask().ok).toBe(true);
    run(2500);
    expect(phase(v)).toBe('live');
    v.stop();
  });

  it('a phone whose network dies at the very moment of Go: the show starts without it, within seconds', () => {
    const { v } = venue(4, [0, 1, 2, 3].map(() => steady(60)));
    passTest(v);
    v.cmd({ k: 'next' });
    until(() => phase(v) === 'ready', 3000);
    ready(v);
    const tt = v.phones.find((p) => p.team === 'TT')!;
    tt.blipUntil = Date.now() + 60_000; // its network dies at this very moment
    v.cmd({ k: 'go' });
    run(1000);
    expect(hostOf(v).starting).toMatchObject({ kind: 'go', waiting: ['TT'] });
    run(3500);
    expect(phase(v)).toBe('live');
    expect(screenOf(v).game!.text).not.toBeNull();
    expect(v.state.cur!.needs).not.toContain('TT');
    expect(v.state.cur!.paused).toBe(false);
    v.stop();
  });

  /* ---------------------------------------------------------------- free pressing and the list */

  it('one press locks nobody: 10 s for the others, then 1-2-3 with times; wrong asks the next; no buzz costs nothing', () => {
    const { v } = venue(5, [0, 1, 2, 3].map(() => steady(60)));
    passTest(v);
    goLive(v);
    const armAt = v.state.cur!.armAt!;
    const at = (team: string, ms: number) => setTimeout(() => expect(v.phones.find((p) => p.team === team)!.press()).not.toBeNull(), armAt + ms - Date.now());
    at('GR', 4000);
    at('SC', 9000);
    at('TT', 13_700);
    until(() => Date.now() >= armAt + 5000, 9000);
    // Others can still press; nobody sees order or times yet; the last seconds run.
    expect(phase(v)).toBe('live');
    expect(phoneOf(v, 'GR').mode).toBe('pressed');
    expect(phoneOf(v, 'GR').place).toBeNull();
    expect(phoneOf(v, 'SC')).toMatchObject({ mode: 'live', closing: true });
    expect(screenOf(v).game).toMatchObject({ closing: true, pressed: ['GR'], photo: [] });
    expect(Math.abs(screenOf(v).game!.endsAt! - (armAt + 14_000))).toBeLessThan(30);
    until(() => phase(v) === 'buzzed', 12_000);
    expect(Date.now() - armAt).toBeGreaterThan(14_000);
    expect(Date.now() - armAt).toBeLessThan(15_200);
    run(300);
    const g = screenOf(v).game!;
    expect(g.photo.map((p) => p.team)).toEqual(['GR', 'SC', 'TT']);
    [4000, 9000, 13_700].forEach((ms, i) => expect(Math.abs(g.photo[i].pressMs - ms)).toBeLessThan(30));
    expect(g.winner!.team).toBe('GR');
    expect(phoneOf(v, 'SC')).toMatchObject({ mode: 'late', place: 2, queuePos: 1 });
    expect(phoneOf(v, 'DD')).toMatchObject({ mode: 'late', place: null, queuePos: null });
    expect(hostOf(v).cur!.nextInLine).toBe('SC');
    v.cmd({ k: 'wrong' });
    run(700);
    expect(v.state.cur!.winner).toMatchObject({ team: 'SC', queued: true });
    v.cmd({ k: 'correct' });
    run(700);
    v.cmd({ k: 'reveal' });
    run(700);
    expect(Object.fromEntries(v.state.teams.map((t) => [t.id, t.score]))).toEqual({ GR: -1, SC: 1, TT: 0, DD: 0 });
    v.stop();
  });

  it('the list comes at once when all 4 have pressed; everyone wrong closes the name; clue reopens it only for teams left', () => {
    const { v } = venue(6, [0, 1, 2, 3].map(() => steady(60)));
    passTest(v);
    goLive(v);
    const armAt = v.state.cur!.armAt!;
    ['DD', 'SC', 'GR', 'TT'].forEach((t, i) => setTimeout(() => v.phones.find((p) => p.team === t)!.press(), armAt + 2000 + i * 500 - Date.now()));
    until(() => phase(v) === 'buzzed', 12_000);
    expect(Date.now() - armAt).toBeLessThan(3700);
    expect(v.state.cur!.buzzes.map((b) => b.team)).toEqual(['DD', 'SC', 'GR', 'TT']);
    for (let i = 0; i < 4; i++) { v.cmd({ k: 'wrong' }); run(700); }
    expect(phase(v)).toBe('closed');
    const id = v.cmd({ k: 'clue' });
    run(500);
    expect(v.host.acks.get(id)!.ok).toBe(false);
    v.stop();
  });

  it('after the list is wrong, Show clue reopens (confirmed again) for the teams that never pressed', () => {
    const { v } = venue(8, [0, 1, 2, 3].map(() => steady(60)));
    passTest(v);
    goLive(v);
    v.phones.find((p) => p.team === 'SC')!.press();
    until(() => phase(v) === 'buzzed', 14_000);
    v.cmd({ k: 'wrong' });
    run(700);
    expect(phase(v)).toBe('closed');
    const w = watchPromise(v, () => ['TT', 'GR', 'DD']);
    v.cmd({ k: 'clue' });
    until(() => phase(v) === 'live', 5000);
    until(() => Date.now() >= v.state.cur!.armAt!, 4000);
    run(400);
    expect(screenOf(v).game!.clue).toBeTruthy();
    expect(phoneOf(v, 'SC').mode).toBe('locked');
    expect(phoneOf(v, 'TT').mode).toBe('live');
    v.phones.find((p) => p.team === 'TT')!.press();
    run(400);
    v.cmd({ k: 'closeBuzz' });
    run(400);
    expect(v.state.cur!.winner!.team).toBe('TT');
    expect(w.bad).toEqual([]);
    v.stop();
  });

  /* ---------------------------------------------------------------- a phone or the projector drops */

  it('a phone drops during a question: the clock runs on, and the phone can still buzz when it is back', () => {
    const { v } = venue(9, [0, 1, 2, 3].map(() => steady(60)));
    passTest(v);
    goLive(v);
    const armAt = v.state.cur!.armAt!;
    const [, tt, gr] = v.phones;
    run(2000);
    gr.disconnect();
    run(8000);
    expect(v.state.cur!.paused).toBe(false);
    expect(screenOf(v).game!.text).not.toBeNull();
    expect(screenOf(v).teams.find((t) => t.id === 'GR')!.away).toBe(true);
    expect(hostOf(v).ready.teams.find((t) => t.team === 'GR')).toMatchObject({ ok: false, why: 'offline', hold: false });
    gr.connect();
    run(1500);
    expect(phoneOf(v, 'GR').mode).toBe('live');
    const at = Date.now() - armAt;
    expect(gr.press()).not.toBeNull();
    run(1000);
    tt.press();
    until(() => phase(v) === 'buzzed', 14_000);
    expect(v.state.cur!.buzzes.map((b) => b.team)).toEqual(['GR', 'TT']);
    expect(Math.abs(v.state.cur!.buzzes[0].ms! - at)).toBeLessThan(60);
    v.stop();
  });

  it('round-robin keeps the prompt and deadline during a phone dropout and recovery', () => {
    const { v } = venue(9, [0, 1, 2, 3].map(() => steady(60)));
    v.state.qs[0].topic = 'Emoji movies';
    passTest(v);
    goLive(v);
    const { armAt, endsAt } = v.state.cur!;
    run(armAt! + 1000 - Date.now());
    const text = screenOf(v).game!.text;
    expect(text).toBeTruthy();
    const [sc, , gr] = v.phones;
    gr.disconnect();
    run(6000);
    expect(screenOf(v).game).toMatchObject({ paused: false, text, endsAt, answer: null });
    expect(screenOf(v).teams.find(t => t.id === 'GR')?.online).toBe(false);
    sc.press();
    run(400);
    expect(screenOf(v).game!.pressed).toContain('SC');
    gr.connect();
    expect(ready(v, 12000)).toBe(true);
    run(500);
    expect(screenOf(v).teams.find(t => t.id === 'GR')?.ready).toBe(true);
    expect(v.state.cur!.paused).toBe(false);
  });

  it('the host stops the clock: Carry on never waits for a phone, and times go on where they stood', () => {
    const { v } = venue(9, [0, 1, 2, 3].map(() => steady(60)));
    passTest(v);
    goLive(v);
    const armAt = v.state.cur!.armAt!;
    const [sc, tt, gr] = v.phones;
    run(armAt + 5000 - Date.now());
    tt.press();
    run(1000);
    v.cmd({ k: 'pause' });
    until(() => v.state.cur!.paused, 3000);
    const pausedAfter = v.state.cur!.pausedAt! - armAt;
    sc.disconnect();
    run(40_000);
    expect(screenOf(v).game).toMatchObject({ paused: true, text: null });
    const id = v.cmd({ k: 'resume' });
    until(() => !v.state.cur!.paused, 5000);
    expect(v.host.acks.get(id)).toMatchObject({ ok: true });
    const arm2 = v.state.cur!.armAt!;
    run(arm2 + 2000 - Date.now());
    gr.press();
    run(500);
    expect(v.state.cur!.buzzes.map((b) => b.team)).toEqual(['TT', 'GR']);
    // TT at 5.0 s; GR's time counts only clock time, not the 40 s the clock stood still.
    expect(Math.abs(v.state.cur!.buzzes[0].ms! - 5000)).toBeLessThan(30);
    expect(Math.abs(v.state.cur!.buzzes[1].ms! - (pausedAfter + 2000))).toBeLessThan(60);
    // The others' 10 s also stood still: about 10 − (paused − 5) − 2 s are left.
    until(() => phase(v) === 'buzzed', 15_000);
    expect(Math.abs(Date.now() - arm2 - (15_000 - pausedAfter))).toBeLessThan(900);
    v.stop();
  });

  it('a team that has already pressed may lose its phone: no pause. A dropped projector does pause', () => {
    const { v } = venue(10, [0, 1, 2, 3].map(() => steady(60)));
    passTest(v);
    goLive(v);
    const [sc] = v.phones;
    sc.press();
    run(500);
    sc.disconnect();
    run(6000);
    expect(v.state.cur!.paused).toBe(false);
    v.screen.hide();
    run(3500);
    expect(v.state.cur).toMatchObject({ paused: true, heldBy: ['screen'] });
    v.stop();
  });

  it('a spare name can take the place of one that was interrupted', () => {
    const { v } = venue(11, [0, 1, 2, 3].map(() => steady(60)));
    passTest(v);
    goLive(v);
    const old = v.state.cur!.q;
    const total = v.state.qs.length;
    v.cmd({ k: 'pause' });
    until(() => v.state.cur!.paused, 5000);
    v.cmd({ k: 'swap' });
    run(500);
    expect(phase(v)).toBe('ready');
    expect(v.state.cur!.q.id).not.toBe(old.id);
    expect(v.state.cur!.q.round).toBe(old.round);
    expect(v.state.qs.length).toBe(total);
    v.hub.refreshData(); // the names bank agrees with the swap
    expect(v.state.qs.some((n) => n.id === old.id)).toBe(false);
    expect(v.state.cur!.q.id).toBe(v.state.qs[v.state.cur!.idx].id);
    v.stop();
  });

  /* ---------------------------------------------------------------- review, undo, secrecy, pairing */

  it('a press the network held up is flagged, and the host can move that team to first (and undo it)', () => {
    const { v } = venue(12, [0, 1, 2, 3].map(() => steady(150)), false);
    passTest(v);
    goLive(v);
    const [sc, tt] = v.phones;
    run(1000);
    tt.blipUntil = Date.now() + 450;
    tt.press();
    run(100);
    sc.press();
    run(1500);
    v.cmd({ k: 'closeBuzz' });
    run(800);
    expect(v.state.cur!.winner!.team).toBe('SC');
    expect(hostOf(v).cur!.buzzes.find((b) => b.team === 'TT')?.review).toBe(true);
    v.cmd({ k: 'overrule', team: 'TT' });
    run(800);
    expect(v.state.cur!.winner!.team).toBe('TT');
    expect(v.state.cur!.buzzes.map((b) => b.team)).toEqual(['TT', 'SC']);
    expect(v.state.cur!.buzzes[0].ms!).toBeLessThan(v.state.cur!.buzzes[1].ms!);
    v.cmd({ k: 'undo' });
    run(800);
    expect(v.state.cur!.winner!.team).toBe('SC');
    // Undoing the list itself lets every team press again, after a fresh confirmed start.
    v.cmd({ k: 'undo' });
    run(800);
    expect(v.state.cur).toMatchObject({ phase: 'live', paused: true, buzzes: [] });
    v.cmd({ k: 'redo' });
    run(800);
    expect(v.state.cur!.buzzes.map((b) => b.team)).toEqual(['SC', 'TT']);
    v.stop();
  });

  it('a server restart while teams are pressing keeps the presses, and covers the question until Resume', () => {
    const { v } = venue(13, [0, 1, 2, 3].map(() => steady(60)));
    passTest(v);
    goLive(v);
    run(3000);
    v.phones[2].press();
    run(500);
    const before = v.state.cur!.buzzes;
    const again = new Venue(makeRng(14), { phoneLinks: [0, 1, 2, 3].map(() => steady(60)), db: v.d });
    expect(again.state.cur).toMatchObject({ phase: 'live', paused: true });
    expect(again.state.cur!.buzzes).toEqual(before);
    again.stop();
    v.stop();
  });

  it('the host log never shows a name before it is revealed; no clue unless the host shows it', () => {
    const { v } = venue(15, [0, 1, 2, 3].map(() => steady(40)));
    passTest(v);
    goLive(v);
    const q = v.state.cur!.q;
    const load = () => hostOf(v).log.find((e) => e.kind === 'LOAD')!;
    expect(load().text).not.toContain(q.answer);
    expect(load().secret).toContain(q.answer);
    expect(screenOf(v).game!.clue).toBeNull();
    v.cmd({ k: 'clue' });
    run(500);
    expect(screenOf(v).game!.clue).toBe(q.clue);
    v.cmd({ k: 'reveal' });
    run(800);
    expect(load().text).toContain(q.answer);
    expect(load().secret).toBeUndefined();
    v.stop();
  });

  it('connect buzzers: only the team on screen has a code; a phone holds one team’s slot only', () => {
    const { v } = venue(31, [0, 1, 2, 3].map(() => steady(40)));
    const shown = () => screenOf(v).pairing.filter((p) => p.code).map((p) => p.team);
    const ids = v.phones.map((p) => p.team!);
    for (const t of ids) { v.cmd({ k: 'replacePhone', team: t }); run(300); }
    expect(shown()).toEqual([]);
    v.cmd({ k: 'scene', scene: 'pairing' });
    run(300);
    expect(screenOf(v).pairTeam).toBe(ids[0]);
    for (const t of ids) { v.cmd({ k: 'pairStep', team: t }); run(700); expect(shown()).toEqual([t]); }
    v.cmd({ k: 'pairStep', team: null });
    run(700);
    expect(shown()).toEqual([]);
    store.pairDevice(v.d, ids[1], 'phone-mixed-0001', 'x');
    store.pairDevice(v.d, ids[0], 'phone-mixed-0001', 'x');
    const teams = store.listTeams(v.d);
    expect(teams.find((t) => t.id === ids[0])!.device).toBe('phone-mixed-0001');
    expect(teams.find((t) => t.id === ids[1])!).toMatchObject({ device: null, pairOpen: true });
    v.stop();
  });

  for (const [name, links] of [
    ['office Wi-Fi, far server', () => [0, 1, 2, 3].map(() => wifi(300))],
    ['two on Wi-Fi, two on 4G', () => [wifi(300), wifi(300), lte(300), lte(300)]],
    ['crowded, lossy Wi-Fi', () => [0, 1, 2, 3].map(() => busy(300))],
  ] as [string, () => Link[]][]) {
    it(`healthy phones never stop the clock by mistake: ${name}`, () => {
      R = makeRng(91);
      const { v } = venue(91, links());
      passTest(v);
      const names = Math.max(20, Math.round(RACES / 5));
      let stopped = 0;
      for (let i = 0; i < names; i++) {
        goLive(v);
        until(() => phase(v) !== 'live' || v.state.cur!.paused, 70_000); // a whole 60 s with nobody pressing
        if (v.state.cur!.paused) stopped++;
        v.cmd({ k: 'reveal' });
        until(() => phase(v) === 'revealed', 3000);
        if (i % 40 === 39) { v.hub.switchShow(store.createShow(v.d, `Healthy ${i}`)); run(500); passTest(v); }
      }
      console.info(`[healthy] ${name}: ${names} full minutes on air, stopped by mistake ${stopped}`);
      v.stop();
      expect(stopped).toBe(0);
    }, 600_000);
  }
});
