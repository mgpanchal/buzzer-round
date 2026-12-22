# Buzzer Round: instructions for Claude Code

@AGENTS.md

Office quiz show for 4 teams: questions on a projector (text, film dialogue, song, video, picture), one phone buzzer per team, no answer options. Teams buzz, say the answer out loud, the host marks right or wrong. Live at https://mpanchal.com/buzzer/. Owner: Mangesh (mgpanchal). Read `README.md` for the folder map and settings.

## Pushing to `main` puts it live

A push or merge to `main` runs the checks on GitHub Actions and, if they pass, deploys to the live site at once (`.github/workflows/ci-deploy.yml`). So:

- Work on a branch and open a pull request. Branches and pull requests are only checked, never deployed.
- Push to `main` only when the user asks for it, and remind them to check with Mangesh first if an event is on that day: a deploy restarts the game for about two seconds.
- Run every check locally before pushing (list below). Never push with a failing or skipped test.
- Changes to `.md` files only do not deploy.

## Commands

```bash
npm ci
cp .env.example .env.local   # own BUZZER_PIN and a 32+ character BUZZER_SESSION_SECRET
npm run dev                  # http://localhost:3104/buzzer/  (host: /buzzer/host/, projector: /buzzer/screen/)
npm run typecheck
npm run lint                 # 0 errors; the existing location.href warnings are known
npm test                     # about 2-5 minutes; includes the race simulations
npm run build                # must pass: it is what the server runs
```

Robot phones for trying a show locally: `node --experimental-strip-types scripts/phones-bot.ts http://localhost:3104 <pin> 3000 6000`. Press host buttons from the terminal: `node scripts/host-cmd.mjs http://localhost:3104 <pin> next wait:ready go wait:buzzed wrong`. End to end with 4 fake phones: `npm run sim -- http://localhost:3104 <pin> 9`.

To speed up tests, run files in parallel (`npx vitest run lib/hub.sim.test.ts` alone takes the longest). Do not lower the race counts in the simulations to make them pass.

## Rules that must not break

1. **Secrets and real questions never go into git.** The repo is public. No `.env.local`, no `.data/`, no PIN, no server address, no keys. The real show questions and their songs, videos and pictures live only in the live database: if they were in the repo, teams could read the answers. Sample questions in `lib/seed.ts` must stay made-up examples.
2. **The projector and the phones never get an answer, a file name or the press order early.** The server decides what each screen may see (`lib/hub.ts`, the view functions). The answer appears only when the host presses Show the answer; the list order only when the buzzers close. Tests in `lib/hub.clips.test.ts` and `lib/hub.sim.test.ts` check this. Keep them passing, and add a test when you send new data to a screen.
3. **The buzzer referee is the heart of the game.** Presses are ranked by press time measured on the phone (`lib/clock.ts`, `lib/game/referee.ts`), not by arrival. Every team may press; the others get 10 seconds after the first press; then the host asks the list in order (wrong −1 at once and the next team answers, right +1 when the answer is shown). Do not change this without the owner asking for it.
4. **A phone never stops the show (owner's rule, 2026-12-22).** Before the first question every team connects its phone once and passes the press test. After that, keeping the phone on is the player's job: a phone that locks, closes the page or loses the Wi-Fi must not stop the clock, must not lock Go, Carry on, Show clue or Open again, and must not call a start off. It lights up again by itself when it is back, also in the middle of a question. Go still waits a moment for phones that are loading the new question, and for the projector (`holding` in `lib/protocol.ts`). `lib/phones-drop.test.ts` checks all of this.
5. **The game state is event-sourced and pure** (`lib/game/engine.ts`). Change state only through events, so undo, restart recovery and the log keep working. Database changes need a migration in `lib/db.ts` that keeps existing data.
6. **Paths stay under `/buzzer`** (`basePath` in `next.config.ts`). The domain root and the other games on the same server are separate apps: never touch them.

## Design rules

- The look is Name Scramble's "Midnight Marquee": violet stage, pink and cyan beams, cream-gold 3D tiles, Bricolage Grotesque (Hind for Hindi letters), JetBrains Mono for times. Styles and colours are in `app/globals.css`; projector parts in `components/screen/parts.tsx`.
- The projector is a fixed 1280×720 stage scaled to fit. Check every change at that size with the longest text (120-character question, long team names, Hindi) so nothing overflows.
- The host screen stays uncluttered: one clear main action at a time, and never repeat what the mini projector already shows. Pairing is one **Pair buzzers** button, then Next per team.
- Plain words on every screen, for people at an office party. No jargon on the projector or phones.
- Professional, broadcast-quality finish: not a basic or student-style game.

## How to work

- Before changing code, read the files involved. This Next.js version differs from older ones (see `AGENTS.md`).
- Keep changes small and focused; one pull request per change, with a clear description of what changed and how it was tested.
- Look at the result in a browser (projector at 1280×720, phone at 390×844, host at 1366×768 and 1440×900) before saying a UI change is done.
- If something is unclear about how the show should behave, ask the user instead of guessing.
