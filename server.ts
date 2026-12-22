/**
 * Buzzer Round server: Next.js (pages and admin API) plus the WebSocket hub (live buzzers, host, projector)
 * on one port. Built into dist/server.mjs by scripts/build-server.mjs.
 *   dev:  npm run dev     (http://localhost:3104/buzzer/)
 *   prod: node dist/server.mjs   (systemd: mpanchal-buzzer, behind Apache at /buzzer/)
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const dev = process.argv.includes('--dev');
if (!dev) (process.env as Record<string, string>).NODE_ENV = 'production';

// Both packages are CommonJS: take the export from wherever the interop put it.
const envMod = (await import('@next/env')) as unknown as { loadEnvConfig?: (dir: string, dev: boolean) => void; default: { loadEnvConfig: (dir: string, dev: boolean) => void } };
(envMod.loadEnvConfig ?? envMod.default.loadEnvConfig)(process.cwd(), dev);

type NextFactory = typeof import('next').default;
const nextMod = (await import('next')) as unknown as { default: NextFactory | { default: NextFactory } };
const next: NextFactory = typeof nextMod.default === 'function' ? nextMod.default : nextMod.default.default;
const { WebSocketServer } = await import('ws');
const { db } = await import('./lib/db');
const { Hub } = await import('./lib/hub');
const { PORT } = await import('./lib/config');
const { clearTemp } = await import('./lib/mediaFiles');

const HOST = process.env.HOST || (dev ? 'localhost' : '127.0.0.1');

function buildId(): string {
  try {
    return fs.readFileSync(path.join(process.cwd(), '.next', 'BUILD_ID'), 'utf8').trim() || 'dev';
  } catch {
    return 'dev';
  }
}

const app = next({ dev, hostname: HOST, port: PORT });
const handle = app.getRequestHandler();
await app.prepare();
const nextUpgrade = app.getUpgradeHandler();

clearTemp();
const hub = new Hub(db(), dev ? `dev-${Date.now()}` : buildId());
globalThis.__buzzerHub = hub;

const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
hub.attach(wss);

const server = http.createServer((req, res) => {
  void handle(req, res);
});
server.on('upgrade', (req, socket, head) => {
  if ((req.url || '').startsWith('/buzzer/ws')) {
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  } else {
    void nextUpgrade(req, socket, head);
  }
});
server.keepAliveTimeout = 65_000;
server.requestTimeout = 30 * 60_000; // a 250 MB video over a slow office line takes longer than the 5 minutes Node allows
server.listen(PORT, HOST, () => {
  console.log(`> Buzzer Round on http://${HOST}:${PORT}/buzzer/ (${dev ? 'development' : 'production'})`);
});

const shutdown = () => {
  hub.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
