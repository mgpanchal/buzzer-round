import { requireSignIn } from '@/lib/session';
import { liveHub } from '@/lib/hubRef';
import { db } from '@/lib/db';
import { currentShowId, listEvents } from '@/lib/store';
import type { GameView } from '@/lib/protocol';
import Preview from './Preview';

export const metadata = { title: 'Category preview' };

export default async function Page() {
  await requireSignIn();
  const d = db();
  const start = listEvents(d, currentShowId(d)).find(row => row.ev.type === 'START')?.ev;
  const screen = liveHub()?.screenView();
  if (!screen?.roundRobin || start?.type !== 'START') return <p>Open a round-robin show in Settings to preview categories.</p>;
  const slides = [...start.qs, ...start.rules.tieQuestions ?? []].map((q,i) => {
    const game: GameView = {
      roundName: q.topic ?? '', instruction: q.instruction, category: q.category, format: q.format,
      text: q.text, no: i+1, noInRound: i%8+1, roundNo: q.round, roundTotal: q.round === 6 ? 3 : 8, tiebreak: q.round === 6,
      kind: q.kind, phase: 'live', paused: false, armAt: 0, endsAt: 60000, remaining: 60000,
      buzzMs: 60000, closing: false, othersMs: 0, pressed: [], heldBy: [], starting: false,
      answerEndsAt: null, answerMs: 10000, clue: null, answer: null, media: null,
      listening: false, winner: null, photo: [], outcome: null, solvedBy: null, wrongBy: [],
    };
    return {game, clues: q.lastClue ? [q.clue, q.lastClue] : []};
  });
  return <Preview slides={slides} screen={{...screen, game:null, pairing:[], files:[], total:start.qs.length,
    teams:screen.teams.map(t => ({...t, locked:false, pressed:false, ready:true, online:true}))}} />;
}
