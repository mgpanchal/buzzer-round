/**
 * End-to-end simulation against a running server: signs in as host, pairs 4 phones by their codes (each with
 * its own fake network delay), then plays names: GO, every phone presses at a random moment, the server
 * judges, the host marks right or wrong. Checks that the earliest real press wins and scores add up.
 *
 *   npm run sim -- http://localhost:3104 <host-or-admin-password> [names=6]
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- a test script reading loose JSON messages */
import { WebSocket } from 'ws';
import { ClockSync } from '../lib/clock';

const base = (process.argv[2] || 'http://localhost:3104').replace(/\/$/, '');
const password = process.argv[3] || '';
const rounds = Number(process.argv[4] || 6);
const wsBase = base.replace(/^http/, 'ws') + '/buzzer/ws';

type Msg = Record<string, any>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function open(url: string, headers: Record<string, string> = {}, delay = 0) {
  // autoPong off: the fake phone answers the server's pings after its network delay, like a real slow phone.
  const ws = new WebSocket(url, { headers, autoPong: false });
  ws.on('ping', (d) => setTimeout(() => ws.readyState === 1 && ws.pong(d), delay * 2));
  const inbox: Msg[] = [];
  let load = '';
  const waiters: ((m: Msg) => void)[] = [];
  // The same clock sync as a real phone (lib/clock.ts), over the real internet plus this phone's fake delay.
  const sync = new ClockSync();
  ws.on('message', (data) => {
    const m = JSON.parse(String(data));
    setTimeout(() => {
      if (m.t === 'pong') sync.add(m.c, m.s, Date.now());
      if (m.t === 'arm') send({ t: 'armed', id: m.id }); // "I have the start time": the letters wait for this
      if (m.t === 'view' && m.v.load) load = m.v.load;
      inbox.push(m);
      waiters.splice(0).forEach((w) => w(m));
    }, delay);
  });
  const send = (m: Msg) => setTimeout(() => ws.readyState === 1 && ws.send(JSON.stringify(m)), delay);
  const next = (pred: (m: Msg) => boolean, ms = 8000) =>
    new Promise<Msg>((resolve, reject) => {
      const found = inbox.find(pred);
      if (found) {
        inbox.splice(inbox.indexOf(found), 1);
        return resolve(found);
      }
      const t = setTimeout(() => reject(new Error('timeout waiting for message')), ms);
      const w = (m: Msg) => {
        if (pred(m)) {
          clearTimeout(t);
          inbox.splice(inbox.indexOf(m), 1);
          resolve(m);
        } else waiters.push(w);
      };
      waiters.push(w);
    });
  const ready = new Promise<void>((r) => ws.on('open', () => r()));
  const ping = () => {
    const c = Date.now();
    send({ t: 'ping', c, e: sync.ready ? c + sync.offset : undefined });
  };
  /** Like the real page: "this name's button (or tiles) is on my screen". */
  const report = () => load && send({ t: 'ready', load, visible: true, clock: Math.round(Math.min(900, sync.ready ? sync.error : 900)), started: true, media: 'ready' });
  return { ws, send, next, ready, inbox, sync, ping, report, serverNow: () => Date.now() + sync.offset };
}

async function main() {
  const login = await fetch(`${base}/buzzer/api/login/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ pin: password }),
  });
  if (!login.ok) throw new Error(`login failed: ${login.status} ${await login.text()}`);
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const host = open(`${wsBase}?role=host`, { cookie });
  await host.ready;
  let view = (await host.next((m) => m.t === 'view')).v;
  let n = 0;
  const cmd = async (c: Msg) => {
    const id = `c${++n}`;
    host.send({ t: 'cmd', id, cmd: c });
    const a = await host.next((m) => m.t === 'ack' && m.id === id);
    if (!a.ok) throw new Error(`${c.k}: ${a.message}`);
  };
  const latest = () => {
    const vs = host.inbox.filter((m) => m.t === 'view');
    if (vs.length) {
      view = vs.at(-1)!.v;
      host.inbox.splice(0, host.inbox.length, ...host.inbox.filter((m) => m.t !== 'view'));
    }
    return view;
  };

  // Free every slot, then pair 4 phones with different network delays.
  for (const d of view.devices) await cmd({ k: 'replacePhone', team: d.team });
  view = latest();
  const delays: Record<string, number> = { SC: 15, TT: 120, GR: 260, DD: 60 };
  const phones: Record<string, ReturnType<typeof open>> = {};
  for (const d of view.devices) {
    const j = open(`${wsBase}?role=join`);
    await j.ready;
    j.send({ t: 'pair', code: d.code, device: `sim-${d.team}-${Date.now()}`, info: 'simulator' });
    const p = await j.next((m) => m.t === 'paired' || m.t === 'pairError');
    if (p.t !== 'paired') throw new Error(`pairing ${d.team}: ${p.message}`);
    j.ws.close();
    const ph = open(`${wsBase}?role=phone&token=${encodeURIComponent(p.token)}`, {}, delays[d.team]);
    await ph.ready;
    for (let i = 0; i < 6; i++) {
      ph.ping();
      await sleep(120);
    }
    setInterval(ph.ping, 2000).unref();
    setInterval(ph.report, 1000).unref();
    phones[d.team] = ph;
  }
  await sleep(9000); // let the server measure every phone's ping and lag
  for (const [team, ph] of Object.entries(phones)) console.log(`${team}: +${delays[team]} ms each way, clock ±${ph.sync.error.toFixed(0)} ms`);
  console.log('paired:', Object.keys(phones).join(' '));

  // A name left from an earlier run may still wait for its reveal.
  const start = latest().cur?.game?.phase;
  if (start && start !== 'ready' && start !== 'revealed') await cmd({ k: 'reveal' });
  // A projector is part of the load check too.
  const screen = open(`${wsBase}?role=screen`, { cookie });
  await screen.ready;
  setInterval(screen.report, 1000).unref();
  let letters = 0; // when the letters of the name on air reached the projector
  screen.ws.on('message', (d) => {
    const m = JSON.parse(String(d));
    if (m.t === 'view' && m.v.game?.phase === 'live' && !letters && m.v.game.text !== null) letters = Date.now();
  });
  await sleep(2500);
  // Every buzzer proves its button with a press test before the first name.
  await cmd({ k: 'testStart' });
  await sleep(2500);
  for (const p of Object.values(phones)) p.send({ t: 'test', at: p.serverNow() });
  await sleep(1500);
  await cmd({ k: 'testStop' });

  let ok = 0;
  let pairs = 0;
  let right = 0;
  for (let r = 0; r < rounds; r++) {
    await cmd({ k: 'next' });
    for (let i = 0; i < 40 && !latest().ready?.all; i++) await sleep(200);
    letters = 0;
    const t0 = Date.now();
    await cmd({ k: 'go' });
    for (let i = 0; i < 60 && latest().cur?.game?.phase !== 'live'; i++) await sleep(100);
    const armAt = latest().cur.game.armAt;
    const lead = armAt - phones.SC.sync.offset - letters; // how long the letters waited, covered, for the start
    await sleep(Math.max(0, armAt - phones.SC.serverNow()) + 300);
    // Every team presses at its own moment; the list must be in the order of the presses, not of the arrivals.
    const press: Record<string, number> = {};
    for (const team of Object.keys(phones)) {
      const wait = 50 + Math.random() * 700;
      setTimeout(() => {
        press[team] = phones[team].serverNow();
        phones[team].send({ t: 'buzz', at: press[team], id: `b${r}${team}` });
      }, wait);
    }
    for (let i = 0; i < 150 && latest().cur?.game?.phase !== 'buzzed'; i++) await sleep(100);
    const list: string[] = latest().cur.buzzes.map((b: Msg) => b.team);
    let good = list.length === Object.keys(phones).length;
    list.forEach((a, i) => list.slice(i + 1).forEach((b) => {
      if (Math.abs(press[a] - press[b]) < 30) return; // too close to call
      pairs++;
      if (press[a] < press[b]) right++;
      else good = false;
    }));
    console.log(`name ${r + 1}: ${list.join(' > ')}${good ? '' : '  WRONG ORDER'}, Go to lights ${armAt - phones.SC.sync.offset - t0 | 0} ms, letters at the projector ${lead | 0} ms before`);
    if (good) ok++;
    // Ask down the list: the first is wrong every third name, then right.
    if (r % 3 === 2) { await cmd({ k: 'wrong' }); await sleep(700); }
    await cmd({ k: 'correct' });
    await sleep(700);
    if (latest().cur?.game?.phase !== 'judged') throw new Error('after Correct the name should wait for the reveal');
    await cmd({ k: 'reveal' });
    await sleep(700);
    if (latest().cur?.game?.phase !== 'revealed') throw new Error('reveal did not show the answer');
  }
  const v = latest();
  console.log('scores:', v.teams.map((t: Msg) => `${t.id} ${t.score}`).join(' · '));
  console.log(`${ok}/${rounds} lists fully right · ${right}/${pairs} pairs of teams in the true order`);
  screen.ws.close();
  for (const p of Object.values(phones)) p.ws.close();
  host.ws.close();
  if (ok !== rounds) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
