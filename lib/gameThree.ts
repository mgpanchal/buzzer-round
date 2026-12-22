import { z } from 'zod';
import type { GameQuestion } from './game/engine';
import type { Rules } from './rules';

const formats = ['emoji','text','vowel','clue','odd','text','text','seq','text'];
const line = z.string().trim().min(1).max(180);
export const Deck = z.array(z.object({
  name: line.max(32), how: line, kind: z.string(),
  qs: z.array(z.object({ lines: z.array(line).max(4), answer: line, note: z.string().max(180) })).max(5),
})).length(9).refine(rounds => rounds.every(({kind, qs}, i) =>
  kind === formats[i] && qs.length === (i === 8 ? 3 : 5) &&
  qs.every(q => q.lines.length === (kind === 'odd' ? 4 : kind === 'clue' ? 3 : 1) &&
    (kind !== 'odd' || q.lines.includes(q.answer)))), 'Choose the Game 3 question file.');

export function gameThree(deck: z.infer<typeof Deck>, base: Rules) {
  const groups = deck.map(({kind, qs, name, how}, i) => qs.map(({lines, answer, note}, j): GameQuestion => ({
    id: -(i * 5 + j + 1), round: i === 8 ? 6 : j + 1, topic: name, instruction: how, kind: 'text', format: kind,
    text: kind === 'odd' ? lines.join('\n') : lines[0],
    clue: lines[1] && kind === 'clue' ? lines[1] : '', lastClue: kind === 'clue' ? lines[2] : undefined,
    answer, sub: '', also: [], fact: kind === 'vowel' ? '' : note, category: kind === 'vowel' ? note : '',
    buzzSec: null, buzzFrom: 'start', replays: null, playRest: false, media: null,
  })));
  const categories = groups.slice(0, 8);
  const rounds = Array.from({length: 5}, (_, i) => ({
    name: `Questions ${8*i+1}–${8*i+8}`,
    hint: 'One question from each category. In Who or what am I?, buzz for 30, 20 or 10 points as clues appear.',
    kind: 'mixed' as const, buzzSec: 60,
  }));
  const rules: Rules = {
    ...base, order: 'rounds', correct: 10, wrong: 5, answerSec: 10, othersSec: 0,
    rebound: false, allowNegative: true, suddenDeath: true, tieQuestions: groups[8],
    rounds,
  };
  // A stride of three visits different slots in all five passes through eight categories.
  const qs = rounds.flatMap((_, round) =>
    categories.map((_, slot) => categories[(slot + 3 * round) % categories.length][round])
  );
  return {qs, rules};
}
