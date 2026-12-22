// A stand-in projector for local testing: node scripts/screen-bot.mjs http://localhost:3104 <pin> [seconds]
import WebSocket from 'ws';
const [base, pin, secs = '1800'] = process.argv.slice(2);
const r = await fetch(`${base}/buzzer/api/login/`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ pin }) });
const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/buzzer/ws?role=screen`, { headers: { cookie: r.headers.get('set-cookie').split(';')[0] } });
let v = null;
ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.t === 'view') v = m.v; });
setInterval(() => v && ws.send(JSON.stringify({ t: 'ready', load: v.load, visible: true, clock: 0, started: true, media: v.game?.media ? 'ready' : 'none', stored: v.files.length })), 500);
setTimeout(() => process.exit(0), Number(secs) * 1000);
