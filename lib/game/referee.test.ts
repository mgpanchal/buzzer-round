import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BuzzRec } from './engine';
import { ALLOW, allowance, creditPress, finalAt, rank } from './referee';

describe('allowance', () => {
  it('comes from the server-measured round trip, within limits', () => {
    expect(allowance(100)).toBe(100 * ALLOW.k + ALLOW.base);
    expect(allowance(10)).toBe(ALLOW.min);
    expect(allowance(60_000)).toBe(ALLOW.max);
    expect(allowance(null)).toBe(ALLOW.unknown);
    expect(allowance(NaN)).toBe(ALLOW.unknown);
  });
  it('is tightened by the phone’s real ping lags, never loosened past the cap', () => {
    expect(allowance(300, [140, 150, 160, 155])).toBe(160 + ALLOW.margin);
    expect(allowance(300, [10, 12, 9, 11])).toBe(Math.max(ALLOW.minLagged, 12 + ALLOW.margin));
    expect(allowance(100, [5000, 5000, 5000, 5000])).toBe(allowance(100));
    expect(allowance(100, [10, 10])).toBe(allowance(100));
  });
});

describe('credited press time', () => {
  it('never before the lights, never after arrival, never earlier than the allowance', () => {
    expect(creditPress(900, 1200, 1000, 300)).toBe(1000);
    expect(creditPress(1500, 1200, 1000, 300)).toBe(1200);
    expect(creditPress(NaN, 1200, 1000, 300)).toBe(1200);
    expect(creditPress(10_000, 12_000, 0, 360)).toBe(12_000 - 360);
    expect(creditPress(11_900, 12_000, 0, 360)).toBe(11_900);
  });
  it('always lands inside its window (property)', () => {
    fc.assert(
      fc.property(fc.double({ noNaN: false }), fc.integer({ min: 0, max: 1e7 }), fc.integer({ min: 0, max: 1e7 }), fc.integer({ min: 0, max: 2000 }), (claimed, recv, arm, A) => {
        const t = creditPress(claimed, recv, arm, A);
        expect(t).toBeGreaterThanOrEqual(Math.max(recv - A, arm));
        expect(t).toBeLessThanOrEqual(Math.max(recv, arm));
      }),
    );
  });
});

describe('ranking', () => {
  const b = (team: string, pressAt: number, recvAt: number): BuzzRec => ({ team, pressAt, recvAt, rtt: 50 });
  it('earliest press, then earliest arrival, then team order', () => {
    expect(rank([b('TT', 10, 50), b('SC', 12, 20)]).map((x) => x.team)).toEqual(['TT', 'SC']);
    expect(rank([b('TT', 10, 50), b('SC', 10, 20)]).map((x) => x.team)).toEqual(['SC', 'TT']);
    expect(rank([b('TT', 10, 20), b('SC', 10, 20)], ['SC', 'TT']).map((x) => x.team)).toEqual(['SC', 'TT']);
    expect(rank([b('TT', 10, 20), b('SC', 10, 20)], ['TT', 'SC']).map((x) => x.team)).toEqual(['TT', 'SC']);
  });
});

describe('the 1-4 list', () => {
  it('is final at once when every team has pressed, else when the slowest waiting phone’s time is up', () => {
    expect(finalAt(5000, 0, [300])).toBe(-Infinity);
    expect(finalAt(5000, 2, [300, 450])).toBe(5450);
    expect(finalAt(5000, 1, [])).toBe(5000);
  });

  /**
   * THE THEOREM. Whatever the phones claim and whenever their messages arrive, a buzz arriving after the list
   * went up is credited after pressing had ended. So the order 1-2-3-4 on the projector can never change:
   * it is exactly the list an all-seeing referee would write after waiting for every message.
   */
  it('can never be changed by a later message (property, 20,000 random races)', () => {
    const teams = ['SC', 'TT', 'GR', 'DD'];
    const OTHERS = 10_000;
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            claimed: fc.integer({ min: -2000, max: 40_000 }),
            delay: fc.integer({ min: 0, max: 6000 }),
            press: fc.integer({ min: 0, max: 40_000 }),
            allow: fc.integer({ min: 150, max: 1000 }),
          }),
          { minLength: 4, maxLength: 4 },
        ),
        fc.integer({ min: 1000, max: 60_000 }),
        (ps, buzzMs) => {
          const armAt = 1000;
          const endsAt = armAt + buzzMs;
          const msgs = ps.map((p, i) => ({ team: teams[i], claimed: armAt + p.claimed, recv: armAt + p.press + p.delay, allow: p.allow })).sort((a, b) => a.recv - b.recv);
          const recs: BuzzRec[] = [];
          const closeAt = () => (recs.length ? Math.min(endsAt, Math.min(...recs.map((x) => x.pressAt)) + OTHERS) : endsAt);
          const final = () => {
            const left = msgs.filter((m) => !recs.some((x) => x.team === m.team));
            return finalAt(closeAt(), left.length, left.map((m) => m.allow));
          };
          let up = Infinity; // when the list went up
          for (const m of msgs) {
            if (m.recv > final()) {
              up = final();
              break;
            }
            const pressAt = creditPress(m.claimed, m.recv, armAt, m.allow);
            if (pressAt <= closeAt()) recs.push({ team: m.team, pressAt, recvAt: m.recv, rtt: null });
          }
          const list = rank(recs, teams).map((x) => x.team);
          const end = closeAt();
          for (const m of msgs) {
            if (m.recv <= up || recs.some((x) => x.team === m.team)) continue;
            expect(creditPress(m.claimed, m.recv, armAt, m.allow)).toBeGreaterThan(end);
          }
          expect(new Set(list).size).toBe(list.length);
        },
      ),
      { numRuns: 20_000 },
    );
  });
});
