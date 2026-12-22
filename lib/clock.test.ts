import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ClockSync } from './clock';

describe('clock sync', () => {
  it('one ping bounds the offset by half its round trip', () => {
    const s = new ClockSync();
    // local clock is 5,000 ms behind the server; 40 ms up, 60 ms down
    s.add(1000, 6040, 1100);
    expect(s.offset).toBeCloseTo(4990, 6); // midpoint of [s − r, s − c] = [4940, 5040]
    expect(s.error).toBeCloseTo(50, 1); // (plus 100 ppm of drift during the ping)
    expect(Math.abs(s.offset - 5000)).toBeLessThanOrEqual(s.error);
  });

  it('more pings narrow the interval', () => {
    const s = new ClockSync();
    s.add(1000, 6040, 1100); // [4940, 5040]
    s.add(5000, 10_005, 5015); // [4990, 5005]
    expect(s.error).toBeLessThan(10);
    expect(Math.abs(s.offset - 5000)).toBeLessThanOrEqual(s.error);
  });

  it('the truth is always inside the bound, whatever the network does (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1e9, max: 1e9 }), // true offset
        fc.integer({ min: -50, max: 50 }), // drift, ppm
        fc.array(fc.record({ up: fc.integer({ min: 0, max: 2000 }), down: fc.integer({ min: 0, max: 2000 }), gap: fc.integer({ min: 50, max: 8000 }) }), { minLength: 1, maxLength: 30 }),
        (theta, ppm, pings) => {
          const s = new ClockSync();
          let t = 1_000_000; // true (server) time
          const local = (x: number) => x - theta - ppm * 1e-6 * (x - 1_000_000);
          for (const p of pings) {
            t += p.gap;
            const c = local(t);
            const sv = t + p.up;
            const r = local(t + p.up + p.down);
            s.add(c, sv, r);
            t += p.up + p.down;
            // the true offset right now (server − local)
            const truth = t - local(t);
            expect(Math.abs(s.offset - truth)).toBeLessThanOrEqual(s.error + 1e-3);
          }
          expect(s.resets).toBe(0);
        },
      ),
      { numRuns: 5000 },
    );
  });

  it('a clock jump (sleep, time change) is detected and the old pings are dropped', () => {
    const s = new ClockSync();
    for (let i = 0; i < 8; i++) s.add(1000 + i * 4000, 6000 + i * 4000 + 20, 1000 + i * 4000 + 40);
    expect(Math.abs(s.offset - 5000)).toBeLessThan(25);
    // the local clock jumps back 3 s: true offset is now 8000
    const jumped = s.add(40_000, 48_020, 40_040);
    expect(jumped).toBe(true);
    expect(Math.abs(s.offset - 8000)).toBeLessThanOrEqual(s.error);
    expect(s.resets).toBe(1);
  });
});
