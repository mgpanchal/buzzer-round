// Presses host buttons from the command line (local testing): node scripts/host-cmd.mjs http://localhost:3104 <pin> next wait:ready go wait:buzzed wrong …
// A step is a command name, JSON ({"k":"load","idx":3}), sleep:<ms>, or wait:<phase|ready>.
import WebSocket from 'ws';
const [base, pin, ...steps] = process.argv.slice(2);
const r = await fetch(`${base}/buzzer/api/login/`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ pin }) });
if (!r.ok) throw new Error(`login ${r.status}`);
const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/buzzer/ws?role=host`, { headers: { cookie: r.headers.get('set-cookie').split(';')[0] } });
let v = null;
const acks = new Map();
ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.t === 'view') v = m.v; if (m.t === 'ack') acks.get(m.id)?.(m); });
await new Promise((ok) => ws.on('open', ok));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
while (!v) await sleep(30);
let n = 0;
const line = () => { const g = v.cur?.game; return `${v.program} | ${g ? `Q${g.no} ${v.cur.kind} ${g.phase}${g.paused ? ' PAUSED ' + g.heldBy : ''}${g.listening ? ' listening' : ''} clip ${g.media ? `${g.media.at === null ? 'stopped' : 'playing'}@${g.media.pos} muted=${g.media.muted} plays=${g.media.plays}` : '-'} winner ${g.winner?.team ?? '-'}` : 'no question'} | ready ${v.ready.all} screen ${v.ready.screen.why ?? 'ok'} files ${v.files.stored}/${v.files.total} | ${v.teams.map((t) => `${t.id}${t.score}`).join(' ')}`; };
for (const s of steps) {
  if (s.startsWith('sleep:')) await sleep(Number(s.slice(6)));
  else if (s.startsWith('wait:')) {
    const want = s.slice(5);
    const t = Date.now();
    while (Date.now() - t < 30000 && !(want === 'ready' ? v.ready.all : v.cur?.game.phase === want)) await sleep(50);
  } else {
    const id = `h${++n}`;
    const a = await new Promise((ok) => { acks.set(id, ok); ws.send(JSON.stringify({ t: 'cmd', id, cmd: s.startsWith('{') ? JSON.parse(s) : { k: s } })); });
    await sleep(120);
    if (!a.ok) console.log(`  ! ${s}: ${a.message}`);
  }
  console.log(`${s.padEnd(22)} ${line()}`);
}
ws.close();
