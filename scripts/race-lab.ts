/**
 * The buzzer lab: runs thousands of simulated races per scenario through the real referee and clock-sync code,
 * and prints a report.   npm run lab            (10,000 races per scenario)
 *                        npm run lab -- 2000    (quicker)
 *                        npm run lab -- 10000 --sweep   (compare allowance tunings)
 */
import { ALLOW } from '../lib/game/referee';
import { runScenario, SCENARIOS, type Summary } from '../lib/game/netsim';

const races = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 10_000);
const sweep = process.argv.includes('--sweep');

const p = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(2)}%` : '—');

function table(rows: Summary[]) {
  const head = ['Scenario', 'Races', 'Correct', 'Clear leads', 'Lead>30ms', 'Whole 1-4 order', 'Old way', 'First-arrival', 'List delay p50/p95/max', 'Wrong: why', 'Final?', 'Bound?', 'Clock err p50/p95'];
  const lines = rows.map((s) => {
    const why = Object.entries(s.wrong).filter(([k, v]) => v && k !== 'ok').map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
    return [
      s.title,
      s.races.toLocaleString('en'),
      p(s.correct, s.races),
      `${p(s.decidableCorrect, s.decidable)} of ${s.decidable.toLocaleString('en')}`,
      p(s.gap30[0], s.gap30[1]),
      p(s.order30[0], s.order30[1]),
      p(s.legacyCorrect, s.races),
      p(s.firstArrivalCorrect, s.races),
      `${s.waitP50}/${s.waitP95}/${s.waitMax} ms`,
      why,
      s.finalityBreaks === 0 ? 'yes' : `NO (${s.finalityBreaks})`,
      s.boundBreaks === 0 ? 'yes' : `NO (${s.boundBreaks})`,
      `${s.syncErrP50}/${s.syncErrP95} ms`,
    ];
  });
  console.log(`| ${head.join(' | ')} |`);
  console.log(`| ${head.map(() => '---').join(' | ')} |`);
  for (const l of lines) console.log(`| ${l.join(' | ')} |`);
}

const t0 = Date.now();
if (sweep) {
  const tunings = [
    { margin: 100, minLagged: 120 },
    { margin: 150, minLagged: 150 },
    { margin: 200, minLagged: 150 },
    { margin: 250, minLagged: 200 },
    { margin: 300, minLagged: 250 },
    { margin: 10_000, minLagged: 0 }, // = the round-trip cap alone
  ];
  const base = { ...ALLOW };
  console.log('| Margin over highest recent lag | Honest presses late | Wrong: network | Wrong: other | Wait p50 (far server) | Wait p95 (all) | Cheater wins wrongly |');
  console.log('| --- | --- | --- | --- | --- | --- | --- |');
  for (const t of tunings) {
    Object.assign(ALLOW, base, t);
    const rs = SCENARIOS.map((s, i) => runScenario(s, races, 1000 + i));
    const honest = rs.filter((s) => s.id !== 'cheat');
    const v = honest.reduce((a, s) => a + s.violations, 0);
    const n = honest.reduce((a, s) => a + s.honestClaims, 0);
    const net = honest.reduce((a, s) => a + s.wrong.network + s.wrong.blip, 0);
    const other = rs.reduce((a, s) => a + s.wrong.other, 0);
    const far = rs.find((s) => s.id === 'wifi-far')!;
    const p95 = Math.max(...honest.map((s) => s.waitP95));
    const cheat = rs.find((s) => s.id === 'cheat')!;
    const label = t.margin >= 10_000 ? 'round-trip cap only' : `+${t.margin} ms`;
    console.log(`| ${label} | ${v} of ${n.toLocaleString('en')} (${p(v, n)}) | ${net} | ${other} | ${far.waitP50} ms | ${p95} ms | ${p(cheat.wrong.cheat, cheat.races)} |`);
  }
  Object.assign(ALLOW, base);
} else {
  const rows = SCENARIOS.map((s, i) => runScenario(s, races, 1000 + i));
  table(rows);
  const total = rows.reduce((a, s) => a + s.races, 0);
  const other = rows.reduce((a, s) => a + s.wrong.other, 0);
  const fin = rows.reduce((a, s) => a + s.finalityBreaks, 0);
  console.log(`\n${total.toLocaleString('en')} races in ${((Date.now() - t0) / 1000).toFixed(1)} s. Unexplained wrong decisions: ${other}. Finality breaks: ${fin}.`);
}
