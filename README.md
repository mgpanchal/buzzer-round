# Buzzer Round

An office quiz show for 4 teams. Questions come up on a projector as text, film dialogues, songs, videos or pictures. There are no answer options: a team presses the buzzer on its phone, says the answer out loud, and the host marks it right or wrong.

Live at `https://mpanchal.com/buzzer/`. It is its own app, served under `/buzzer/` only.

## The three screens

| Who | Page | What it does |
|---|---|---|
| Host laptop | `/buzzer/host/` | Control room: run the show, judge answers, undo. Settings for questions, teams, rules, sounds and backups. One PIN. |
| Projector | `/buzzer/screen/` | Opened from the control room on the same laptop (needs the host's sign-in, so nobody can hear clips early). |
| One phone per team | `/buzzer/join/` | The buzzer. Paired by a QR code on the projector, one team at a time. |

## How a question plays

1. The host loads a question. **Go** waits a moment for the phones that are loading it, and for the projector. It never waits for a phone that dropped out: keeping the phone on is the player's job, the show goes on, and the buzzer lights up again by itself when the phone is back.
2. On Go, the question (or clip) and all buzzers light up at the same moment.
3. Every team may press once. After the first press the others get 10 seconds (Rules: "After the first press, the others get").
4. The list comes up in true press order (1, 2, 3, 4). The host asks each team in turn: wrong is −1 at once and the next team answers; right is +1, counted when the host shows the answer.
5. The answer is never shown by itself. The host presses **Show the answer**.

Fairness: each phone syncs its clock with the server and sends the time it was pressed, so the earliest press wins, not the fastest network (`lib/clock.ts`, `lib/game/referee.ts`).

## Run it on your computer

Needs Node.js 22.13 or newer (it uses the built-in `node:sqlite`).

```bash
npm ci
cp .env.example .env.local     # then put your own PIN and a long random secret in it
npm run dev                    # http://localhost:3104/buzzer/
```

Sign in at `http://localhost:3104/buzzer/host/` with the PIN from `.env.local`. A new database (in `.data/`) starts with 10 sample text questions and 2 spares.

To try a show without phones, run robot phones in a second terminal:

```bash
node --experimental-strip-types scripts/phones-bot.ts http://localhost:3104 <your-pin> 3000 6000
```

`scripts/host-cmd.mjs` presses host buttons from the command line, which is handy for testing a flow.

## Checks

```bash
npm run typecheck
npm run lint
npm test               # about 2 minutes: engine, store, Excel, files, and full race simulations through the real hub
npm run build          # production build: Next.js plus dist/server.mjs
npm run sim -- http://localhost:3104 <pin> 9    # end-to-end against a running server: 4 fake phones, checks the press order
```

Run all of them before a pull request. The simulations in `lib/hub.sim.test.ts` and `lib/hub.fuzz.test.ts` are the safety net for the buzzer referee: if one fails, the order of presses may be wrong, so do not skip them.

## Where things are

| Path | What |
|---|---|
| `server.ts` | One Node server: Next.js pages and API plus the WebSocket hub at `/buzzer/ws`. Built to `dist/server.mjs` by `scripts/build-server.mjs`. |
| `lib/game/engine.ts` | The whole game as pure events (load, go, press, buzz, wrong, reveal, undo …). The source of truth. |
| `lib/game/referee.ts` | Ranks presses by press time and decides when the list is final. |
| `lib/hub.ts` | Live server: connections, load check, start confirmation, clocks, what each screen is allowed to see. |
| `lib/protocol.ts` | Every message and view between server, host, projector and phones. |
| `lib/store.ts`, `lib/db.ts` | SQLite: questions (with change history and undo), media, teams, rules, shows, events, backups. |
| `lib/questions.ts`, `lib/rules.ts` | Question and rules schemas (zod) and their checks. |
| `lib/excel.ts` | Excel template, import and results export. |
| `components/screen/` | The projector (1280×720 stage, scaled to fit). |
| `components/phone/Buzzer.tsx` | The team buzzer page. |
| `components/host/` | The control room. |
| `components/admin/` | The settings pages, including the question editor. |
| `app/api/` | Sign-in and the settings API. Everything under `api/admin` and `api/media` needs the host's sign-in. |
| `lib/testkit/` | A simulated venue (phones, projector, network) for the tests. |

## Settings in `.env.local` / the server's environment

| Name | Meaning |
|---|---|
| `BUZZER_PIN` | Host PIN, at least 4 characters. A PIN changed in Settings is stored in the database and wins over this one. |
| `BUZZER_SESSION_SECRET` | At least 32 random characters. Signs the sign-in cookie and the phone tokens. |
| `BUZZER_DATA_DIR` | Where the database, uploaded files and backups go. Default `.data/`. |
| `BUZZER_PUBLIC_URL` | The address phones open, used in the QR codes. |
| `PORT`, `HOST` | Default 3104 and localhost. |

Never commit `.env.local`, `.data/` or anything with a real PIN or secret.

## Ground rules for changes

- Keep the look of Name Scramble ("Midnight Marquee": violet stage, pink and cyan beams, gold tiles, Bricolage Grotesque). Styles are in `app/globals.css`.
- The projector and the phones must never receive an answer, a file name or the press order before the host shows them. Tests check this.
- Keep the host screen uncluttered: do not repeat on it what the mini projector already shows.
- Plain words on every screen, for people at an office party.
- This Next.js version has breaking changes from older ones: read `AGENTS.md`.

## Going live

Push to `main` (or merge a pull request into it). GitHub Actions (`.github/workflows/ci-deploy.yml`) then runs the type check, lint, all tests and the build, and only if all of them pass it puts the new version live at `https://mpanchal.com/buzzer/`. The server builds it beside the running version, checks it, and puts the old one back by itself if a check fails. Watch it under the **Actions** tab.

Before pushing to `main` during an event, ask the owner: a deploy restarts the game for about two seconds (phones and the projector reconnect by themselves, scores are kept).

Pull requests and other branches are only checked, never deployed.
