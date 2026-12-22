/* eslint-disable @typescript-eslint/no-explicit-any -- a test helper reading loose JSON messages */
/**
 * Four robot phones for testing the host panel by hand: pairs every team (host password needed to free the
 * slots), stays connected, and presses its buzzer at a random moment whenever its button lights.
 *   node --experimental-strip-types scripts/phones-bot.ts http://localhost:3104 <host-password> [seconds=600] [spread-ms=4000] [teams]
 * A small spread (say 300) makes every team press almost together: good for testing the buzz queue.
 */
import { WebSocket } from 'ws';

const base = (process.argv[2] || 'http://localhost:3104').replace(/\/$/, '');
const password = process.argv[3] || '';
const life = Number(process.argv[4] || 600) * 1000;
const spread = Number(process.argv[5] || 4000);
const only = process.argv[6]?.split(','); // e.g. TT,GR,DD: leave the other teams for real phones
const wsBase = base.replace(/^http/, 'ws') + '/buzzer/ws';
const delays: Record<string, number> = { SC: 20, TT: 90, GR: 220, DD: 50 };

async function main() {
  const login = await fetch(`${base}/buzzer/api/login/`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ pin: password }) });
  if (!login.ok) throw new Error('login failed');
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const host = new WebSocket(`${wsBase}?role=host`, { headers: { cookie } });
  const all: any = await new Promise((r) => host.on('message', (d) => { const m = JSON.parse(String(d)); if (m.t === 'view') r(m.v); }));
  const hv = { devices: all.devices.filter((d: any) => !only || only.includes(d.team)) };
  for (const d of hv.devices) host.send(JSON.stringify({ t: 'cmd', id: `r${d.team}`, cmd: { k: 'replacePhone', team: d.team } }));
  await new Promise((r) => setTimeout(r, 400));
  for (const d of hv.devices) {
    const delay = delays[d.team] ?? 40;
    const j = new WebSocket(`${wsBase}?role=join`);
    const token: string = await new Promise((resolve, reject) => {
      j.on('open', () => j.send(JSON.stringify({ t: 'pair', code: d.code, device: `bot-${d.team}-${Date.now()}`, info: 'robot phone (Android)' })));
      j.on('message', (x) => { const m = JSON.parse(String(x)); if (m.t === 'paired') resolve(m.token); if (m.t === 'pairError') reject(new Error(m.message)); });
    });
    j.close();
    const ws = new WebSocket(`${wsBase}?role=phone&token=${encodeURIComponent(token)}`, { autoPong: false });
    ws.on('ping', (x) => setTimeout(() => ws.readyState === 1 && ws.pong(x), delay * 2));
    let offset = 0;
    let pressedFor = '';
    let load = '';
    // Like the real page: once a second, "this name's button is on my screen".
    setInterval(() => load && send({ t: 'ready', load, visible: true, clock: 20 }), 1000);
    let testDone: number | null = null;
    const send = (m: any) => setTimeout(() => ws.readyState === 1 && ws.send(JSON.stringify(m)), delay);
    ws.on('open', () => { for (let i = 0; i < 6; i++) setTimeout(() => send({ t: 'ping', c: Date.now() }), i * 100); setTimeout(() => send({ t: 'stats', rtt: delay * 2 }), 1500); });
    ws.on('message', (x) => setTimeout(() => {
      const m = JSON.parse(String(x));
      if (m.t === 'pong') offset = m.s + delay - Date.now();
      if (m.t === 'arm') send({ t: 'armed', id: m.id }); // "I have the start time": the letters wait for this
      if (m.t !== 'view') return;
      const v = m.v;
      load = v.load;
      if (v.mode === 'live' && v.armAt) {
        const key = `${v.nameNo}:${v.armAt}`;
        if (pressedFor === key) return;
        pressedFor = key;
        const wait = Math.max(0, v.armAt - (Date.now() + offset)) + 1200 + Math.random() * spread;
        setTimeout(() => send({ t: 'buzz', at: Date.now() + offset, id: `${key}${d.team}` }), wait);
      }
      if (v.mode === 'test' && v.testAt && testDone !== v.testAt) {
        testDone = v.testAt;
        setTimeout(() => send({ t: 'test', at: Date.now() + offset }), Math.max(0, v.testAt - (Date.now() + offset)) + 300 + Math.random() * 600);
      }
    }, delay));
    console.log(`phone ${d.team} paired (${delay} ms each way)`);
  }
  host.close();
  setTimeout(() => process.exit(0), life);
}
main().catch((e) => { console.error(e); process.exit(1); });
