import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pressingEndsAt } from './game/engine';
import { makeRng, pick, uni, type Link, type Rng } from './game/netsim';
import type { HostView, PhoneView, ScreenView } from './protocol';
import * as store from './store';
import { Venue, type Device } from './testkit/venue';

/**
 * THE OWNER'S RULE: once a team's phone has connected, keeping it on is the player's job. A phone that locks,
 * closes the page, freezes or loses the Wi-Fi never stops or delays the show.
 *
 * Whole shows through the real hub, where phones drop out and come back at every moment, and the host only ever
 * presses the normal buttons (never "Start without…"). An outside checker holds the hub to the rule.
 *   DROP_QUESTIONS=2000 npx vitest run lib/phones-drop.test.ts
 */
const N = Number(process.env.DROP_QUESTIONS ?? 200);

let R: Rng = makeRng(1);
const wifi = (wan: number): Link => ({ up: wan / 2 + uni(R, 2, 8), down: wan / 2 + uni(R, 2, 8), jitter: 3, spikeP: 0.01, spike: [15, 80], lossP: 0.001 });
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
type Log = { events: { ev: { type: string; by?: string[] } }[] };
const phase = (v: Venue) => v.state.cur?.phase as string | undefined;
const phone = (v: Venue, t: string): Device => v.phones.find((p) => p.team === t)!;
const say = (v: Venue, c: Parameters<Venue['cmd']>[0], wait = 200) => {
  const id = v.cmd(c);
  run(wait);
  return v.host.acks.get(id)!;
};
function passTest(v: Venue) {
  v.cmd({ k: 'testStart' });
  run(1500);
  for (const p of v.phones) p.up({ t: 'test', at: p.est() });
  run(1500);
  v.cmd({ k: 'testStop' });
  run(500);
}

type Fault = 'lock' | 'close' | 'freeze' | 'wifi';
/** The four ways a phone really goes away. `wifi` keeps the connection looking open while nothing gets through. */
function breakPhone(p: Device, f: Fault, ms: number) {
  if (f === 'lock') p.hide();
  if (f === 'close') p.disconnect();
  if (f === 'freeze') p.frozen = true;
  if (f === 'wifi') p.blipUntil = Date.now() + ms;
}
function mendPhone(p: Device) {
  p.frozen = false;
  p.blipUntil = Math.min(p.blipUntil, Date.now());
  if (!p.sock) p.connect();
  if (!p.visible) p.show();
}
const isOff = (p: Device) => !p.sock || !p.visible || p.frozen || p.blipUntil > Date.now();

describe('a phone never stops the show', () => {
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
  const open = (seed: number, links: Link[]) => {
    const v = new Venue(makeRng(seed), { phoneLinks: links });
    run(16_000);
    return v;
  };

  for (const [seed, name, off] of [[1, 'now and then', 0.25], [2, 'all the time', 0.7], [3, 'nearly always, often all four at once', 0.95]] as const) {
    it(`${N} questions with phones dropping out ${name}: every normal button works at once, and the clock never stops`, () => {
      R = makeRng(900 + seed);
      const r = R;
      const v = open(900 + seed, [0, 1, 2, 3].map(() => wifi(pick(r, [60, 150, 300]))));
      passTest(v);
      const bad: string[] = [];
      const t = { questions: 0, faults: 0, pressed: 0, back: 0, backPressed: 0, nobodyOn: 0, slowestGo: 0, again: 0, clue: 0, resumed: 0 };
      const logs: Log['events'][] = [];
      const keep = () => logs.push((v.hub as unknown as Log).events);
      const must = (what: string, a: { ok: boolean; message?: string } | undefined) => {
        if (!a?.ok) bad.push(`question ${t.questions}: ${what} was refused: ${a?.message ?? 'no answer'}`);
        return !!a?.ok;
      };
      const started = (what: string, limit = 7000) => {
        const from = Date.now();
        if (!until(() => phase(v) === 'live' && !v.state.cur!.paused, limit)) return void bad.push(`question ${t.questions}: ${what} did not start in ${limit} ms (${phase(v)})`);
        if (what === 'Go') t.slowestGo = Math.max(t.slowestGo, Date.now() - from);
        until(() => Date.now() >= v.state.cur!.armAt!, 5000);
      };
      /** Phones break and come back by themselves, at any moment, for as long as the show runs. */
      let showOn = true;
      const life = (p: Device) => {
        if (!showOn) return;
        if (r() < off) {
          const ms = uni(r, 200, 25_000);
          breakPhone(p, pick(r, ['lock', 'close', 'freeze', 'wifi'] as const), ms);
          t.faults++;
          setTimeout(() => {
            if (!showOn) return;
            mendPhone(p);
            // Back in the middle of a question: the button must be lit again within moments.
            setTimeout(() => {
              if (!showOn || isOff(p) || Date.now() - brokeAt.get(p)! < 1700) return;
              const c = v.state.cur;
              if (c?.phase !== 'live' || c.paused || c.locked.includes(p.team!) || c.buzzes.some((b) => b.team === p.team) || Date.now() < c.armAt! + 1800) return;
              // Not in the last second: the clock can run out while the news is still on its way to the phone.
              const pv = p.view as PhoneView | null;
              if (Date.now() > (pressingEndsAt(v.state) ?? 0) - 1000) return;
              t.back++;
              if (!p.lights()) bad.push(`question ${t.questions}: ${p.team} is back but its button is dark (${pv?.mode})`);
              else if (r() < 0.5 && p.press() !== null) t.backPressed++;
            }, 1800);
            setTimeout(() => life(p), uni(r, 300, 12_000));
          }, ms);
          brokeAt.set(p, Date.now() + ms);
        } else setTimeout(() => life(p), uni(r, 300, 12_000));
      };
      const brokeAt = new Map<Device, number>(v.phones.map((p) => [p, 0]));
      // The first question is played like any other: the phones have connected once and passed the test.
      v.phones.forEach((p) => setTimeout(() => life(p), uni(r, 0, 5000)));

      while (t.questions < N) {
        t.questions++;
        const next = say(v, { k: 'next' });
        if (/played/.test(next?.message ?? '')) {
          // The next show starts with the phones already connected, whatever they are doing now.
          keep();
          t.questions--;
          showOn = false;
          run(26_000);
          v.phones.forEach(mendPhone);
          run(6000);
          v.hub.switchShow(store.createShow(v.d, `Run ${t.questions}`));
          run(500);
          passTest(v);
          showOn = true;
          v.phones.forEach((p) => setTimeout(() => life(p), uni(r, 0, 5000)));
          continue;
        }
        must('Next question', next);
        run(uni(r, 0, 9000)); // the host reads the question out, or is very quick
        // Go may wait a few seconds for a phone that is loading this very question, and never longer.
        const asked = Date.now();
        let go = say(v, { k: 'go' }, 100);
        while (!go?.ok && /Not ready yet/.test(go?.message ?? '') && Date.now() - asked < 4500) go = say(v, { k: 'go' }, 250);
        must('Go', go);
        started('Go');
        if (phase(v) !== 'live') break;
        if (v.phones.every(isOff)) t.nobodyOn++;
        if (r() < 0.15) { // the host stops the clock and carries on
          must('Pause', say(v, { k: 'pause' }));
          run(uni(r, 500, 8000));
          if (phase(v) === 'live') {
            must('Carry on', say(v, { k: 'resume' }));
            started('Carry on');
            t.resumed++;
          }
        }
        for (const p of v.phones) if (r() < 0.5) setTimeout(() => {
          const c = v.state.cur;
          if (c?.phase === 'live' && !isOff(p) && p.press() !== null) t.pressed++;
        }, uni(r, 300, 30_000));
        until(() => phase(v) !== 'live', 80_000);
        if (phase(v) === 'live') { bad.push(`question ${t.questions}: the clock did not run out`); break; }
        while (phase(v) === 'buzzed') must('Judging', say(v, r() < 0.5 ? { k: 'wrong' } : { k: 'correct' }, 500));
        if (phase(v) === 'closed' && v.state.teams.some((x) => !v.state.cur!.locked.includes(x.id)) && r() < 0.4) {
          const clue = !!v.state.cur!.q.clue && !v.state.cur!.clueShown && r() < 0.5;
          must(clue ? 'Show clue' : 'Open again', say(v, { k: clue ? 'clue' : 'again' }));
          started(clue ? 'Show clue' : 'Open again');
          t[clue ? 'clue' : 'again']++;
          until(() => phase(v) !== 'live', 80_000);
          while (phase(v) === 'buzzed') must('Judging', say(v, { k: 'correct' }, 500));
        }
        must('Show the answer', say(v, { k: 'reveal' }, 400));
      }
      keep();
      showOn = false;
      v.stop();
      const stops = logs.flat().filter((e) => e.ev.type === 'PAUSE' && e.ev.by);
      console.info(`[drops ${name}] ${JSON.stringify(t)}`);
      expect(bad).toEqual([]);
      expect(stops).toEqual([]);
      expect(t.slowestGo).toBeLessThan(7000);
      expect(t.faults).toBeGreaterThan(N / 2);
      expect(t.back).toBeGreaterThan(N / 20);
      expect(t.backPressed).toBeGreaterThan(0);
      expect(t.resumed + t.again + t.clue).toBeGreaterThan(N / 10);
    }, 600_000);
  }

  it('what happened in the live show: two iPhones lock in question 1. The clock runs on and both are named', () => {
    const v = open(11, [0, 1, 2, 3].map(() => steady(60)));
    passTest(v);
    say(v, { k: 'next' });
    run(3000);
    expect(say(v, { k: 'go' }).ok).toBe(true);
    until(() => phase(v) === 'live' && Date.now() >= v.state.cur!.armAt!, 5000);
    run(11_000);
    phone(v, 'DD').hide();
    run(3000);
    phone(v, 'SC').hide();
    phone(v, 'SC').disconnect();
    run(3000);
    expect(v.state.cur).toMatchObject({ phase: 'live', paused: false });
    const screen = v.screen.view as ScreenView;
    expect(screen.game!.text).not.toBeNull();
    expect(screen.teams.filter((x) => x.away).map((x) => x.id).sort()).toEqual(['DD', 'SC']);
    expect((v.host.view as HostView).ready.teams.filter((x) => !x.ok).every((x) => !x.hold)).toBe(true);
    phone(v, 'DD').show();
    run(500);
    expect(phone(v, 'DD').press()).not.toBeNull();
    run(300);
    expect(v.state.cur!.buzzes.map((b) => b.team)).toEqual(['DD']);
    v.stop();
  });

  it('a show stopped by a phone before this rule (an old log) carries on with one press, whoever is missing', () => {
    const v = open(12, [0, 1, 2, 3].map(() => steady(60)));
    passTest(v);
    say(v, { k: 'next' });
    run(2000);
    say(v, { k: 'go' });
    until(() => phase(v) === 'live' && Date.now() >= v.state.cur!.armAt!, 5000);
    run(4000);
    (v.hub as unknown as { dispatch(e: unknown): void }).dispatch({ type: 'PAUSE', by: ['DD'] });
    phone(v, 'SC').disconnect();
    run(2000);
    expect(say(v, { k: 'resume' }).ok).toBe(true);
    expect(until(() => phase(v) === 'live' && !v.state.cur!.paused, 3000)).toBe(true);
    v.stop();
  });

  it('before the first question a team that never connected a phone is still waited for; after it, never', () => {
    const v = open(13, [0, 1, 2, 3].map(() => steady(60)));
    passTest(v);
    say(v, { k: 'next' });
    run(5000);
    phone(v, 'GR').disconnect();
    v.d.prepare('UPDATE teams SET device = NULL WHERE id = ?').run('GR');
    run(1000);
    expect(say(v, { k: 'go' })).toMatchObject({ ok: false, message: expect.stringContaining('Golden Rays') });
    expect(say(v, { k: 'go', force: true }).ok).toBe(true);
    until(() => phase(v) === 'live', 5000);
    say(v, { k: 'reveal' }, 500);
    say(v, { k: 'next' });
    run(5000);
    expect(say(v, { k: 'go' }).ok).toBe(true);
    expect(until(() => phase(v) === 'live', 5000)).toBe(true);
    v.stop();
  });

  it('Reset all phones: every phone is let go, scores stay, and each team pairs again with its code', () => {
    const v = open(16, [0, 1, 2, 3].map(() => steady(60)));
    passTest(v);
    say(v, { k: 'next' });
    run(3000);
    say(v, { k: 'adjust', team: 'GR', delta: 3 });
    expect(say(v, { k: 'resetPhones' }).ok).toBe(true);
    run(500);
    const host = () => v.host.view as HostView;
    expect(host().devices.every((d) => !d.paired && !d.online)).toBe(true);
    expect(host()).toMatchObject({ program: 'pairing', pairTeam: 'SC' }); // the first QR code is up already
    expect(host().ready.teams.every((t) => t.why === 'no-phone' && !t.tested)).toBe(true);
    expect(host().teams.find((t) => t.id === 'GR')!.score).toBe(3);
    expect(phone(v, 'SC').received.some((m) => m.t === 'replaced')).toBe(true);
    // An old phone cannot sneak back in with its old pairing; a phone that scans the code can.
    phone(v, 'SC').disconnect();
    phone(v, 'SC').connect();
    run(1500);
    expect(host().devices.find((d) => d.team === 'SC')!.online).toBe(false);
    for (const p of v.phones) {
      store.pairDevice(v.d, p.team!, `dev-${p.team}-0001`, 'new phone');
      p.disconnect();
      p.connect();
    }
    run(6000);
    passTest(v);
    expect(host().ready.all).toBe(true);
    expect(say(v, { k: 'go' }).ok).toBe(true);
    expect(until(() => phase(v) === 'live', 5000)).toBe(true);
    // In the middle of a question it lets the phones go too, and the show goes on.
    expect(say(v, { k: 'resetPhones' }).ok).toBe(true);
    run(5000);
    expect(v.state.cur).toMatchObject({ phase: 'live', paused: false });
    v.stop();
  });

  it('nobody has a phone on: the show still runs, and the host can buzz for a team', () => {
    const v = open(14, [0, 1, 2, 3].map(() => steady(60)));
    passTest(v);
    say(v, { k: 'next' });
    run(5000);
    v.phones.forEach((p) => p.disconnect());
    run(1000);
    expect(say(v, { k: 'go' }).ok).toBe(true);
    expect(until(() => phase(v) === 'live' && Date.now() >= v.state.cur!.armAt!, 3000)).toBe(true);
    run(2000);
    expect(say(v, { k: 'manualBuzz', team: 'TT' }).ok).toBe(true);
    until(() => phase(v) === 'buzzed', 14_000);
    expect(v.state.cur!.winner!.team).toBe('TT');
    v.stop();
  });

  it('a press held up by bad Wi-Fi until the next question never counts there', () => {
    const v = open(15, [0, 1, 2, 3].map(() => steady(60)));
    passTest(v);
    const go = () => {
      say(v, { k: 'next' });
      run(5000);
      expect(say(v, { k: 'go' }).ok).toBe(true);
      expect(until(() => phase(v) === 'live' && Date.now() >= v.state.cur!.armAt!, 8000)).toBe(true);
    };
    go();
    run(3000);
    const sc = phone(v, 'SC');
    sc.blipUntil = Date.now() + 11_000; // the Wi-Fi goes away just as it presses
    expect(sc.press()).not.toBeNull();
    run(300);
    say(v, { k: 'reveal' }, 400);
    go();
    until(() => v.state.cur!.buzzes.length > 0, 8000);
    expect(v.state.cur!.buzzes).toEqual([]); // the old press has arrived by now, and is not in this question
    expect(sc.press()).not.toBeNull();
    run(500);
    expect(v.state.cur!.buzzes.map((b) => b.team)).toEqual(['SC']);
    expect(v.state.cur!.buzzes[0].ms!).toBeGreaterThan(1000);
    v.stop();
  });
});
