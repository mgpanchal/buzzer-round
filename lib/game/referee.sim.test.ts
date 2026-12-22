import { describe, expect, it } from 'vitest';
import { runScenario, SCENARIOS } from './netsim';

/**
 * The buzzer lab as a test: every scenario (office Wi-Fi, far server, 4G, lopsided routes, spikes, packet loss,
 * bufferbloat, photo finishes, ties, buzzer-beaters, busy phones, bad clocks, clock jumps, late joiners, Wi-Fi
 * drops, a hacked phone, chaos) through the real referee and clock sync.
 *   - Every wrong decision must have a physical explanation (clock blur, late network, faulty clock, cheat).
 *     An unexplained one ("other") is a bug.
 *   - No buzz arriving after a decision may ever have beaten it (finality).
 *   - Every honest phone's real clock error is inside its guaranteed bound.
 * LAB_RACES=10000 npx vitest run lib/game/referee.sim.test.ts  for the full 180,000-race run.
 */
const RACES = Number(process.env.LAB_RACES ?? 1500);

describe('buzzer lab', () => {
  for (const [i, sc] of SCENARIOS.entries()) {
    it(`${sc.title}: ${RACES} races, every decision explained`, () => {
      const s = runScenario(sc, RACES, 1000 + i);
      expect(s.wrong.other).toBe(0);
      expect(s.finalityBreaks).toBe(0);
      expect(s.boundBreaks).toBe(0);
      expect(s.decidableCorrect).toBe(s.decidable);
    });
  }

  it('beats the previous judging and first-to-arrive on your setup, and decides fast', () => {
    const far = SCENARIOS.find((s) => s.id === 'wifi-far')!;
    const s = runScenario(far, RACES, 77);
    expect(s.correct).toBeGreaterThan(s.legacyCorrect);
    expect(s.correct).toBeGreaterThan(s.firstArrivalCorrect);
    expect(s.correct / s.races).toBeGreaterThan(0.97);
    expect(s.order30[0] / s.order30[1]).toBeGreaterThan(0.998); // the whole 1-4 list, teams more than 30 ms apart
    expect(s.waitP50).toBeLessThan(600); // the list follows the end of pressing within a moment
  });
});
