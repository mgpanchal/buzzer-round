import { z } from 'zod';
import { KINDS, type Kind } from './questions';

/** Game rules, edited in Settings. Every show takes a copy at its start, so replays never change. */

export interface RoundCfg {
  hint?: string;
  name: string;
  kind: Kind | 'mixed';
  buzzSec: number;
}

export interface Rules {
  tieQuestions?: import('./game/engine').GameQuestion[];
  correct: number;
  wrong: number;
  rebound: boolean;
  allowNegative: boolean;
  suddenDeath: boolean;
  answerSec: number;
  cooldownMs: number;
  /** After the first press, the other teams can still buzz for this many seconds; then the 1-4 list appears. */
  othersSec: number;
  /** Time given when the host opens the buzzers again (after a clue, or when everyone on the list was wrong). */
  againSec: number;
  /** The projector goes dark during a question: stop the clock and the clip. A phone never stops the show. */
  autoPause: boolean;
  /** Replays of a clip, unless the question says otherwise. */
  replays: number;
  calmFlashes: boolean;
  volume: number;
  /** Loudness of songs, dialogues and videos on the projector. */
  clipVolume: number;
  /** One type in each round, or all types mixed through the show. */
  order: 'rounds' | 'mixed';
  rounds: RoundCfg[];
}

export const DEFAULT_RULES: Rules = {
  correct: 1,
  wrong: 1,
  rebound: true,
  allowNegative: true,
  suddenDeath: true,
  answerSec: 5,
  cooldownMs: 500,
  othersSec: 10,
  againSec: 30,
  autoPause: true,
  replays: 1,
  calmFlashes: true,
  volume: 70,
  clipVolume: 90,
  order: 'rounds',
  rounds: [
    { name: 'General knowledge', kind: 'text', buzzSec: 60 },
    { name: 'Dialogues', kind: 'dialogue', buzzSec: 60 },
    { name: 'Songs', kind: 'song', buzzSec: 60 },
    { name: 'Videos', kind: 'video', buzzSec: 60 },
    { name: 'Pictures', kind: 'picture', buzzSec: 60 },
  ],
};

const RoundSchema = z.object({
  name: z.string().trim().min(1, 'Give the round a name').max(30, 'Keep the round name under 30 characters'),
  kind: z.enum([...KINDS, 'mixed']),
  buzzSec: z.number().int().min(5, 'At least 5 seconds to buzz').max(300),
});

export const RulesSchema = z.object({
  correct: z.number().int().min(0).max(100),
  wrong: z.number().int().min(0).max(100),
  rebound: z.boolean(),
  allowNegative: z.boolean(),
  suddenDeath: z.boolean(),
  answerSec: z.number().int().min(2).max(120),
  cooldownMs: z.number().int().min(0).max(5000),
  othersSec: z.number().int().min(1).max(120),
  againSec: z.number().int().min(5).max(300),
  autoPause: z.boolean(),
  replays: z.number().int().min(0).max(5),
  calmFlashes: z.boolean(),
  volume: z.number().int().min(0).max(100),
  clipVolume: z.number().int().min(0).max(100),
  order: z.enum(['rounds', 'mixed']),
  rounds: z.array(RoundSchema).length(5),
});

/** Saved rules, with any field an older version did not have filled from the defaults. */
export function parseRules(raw: unknown): Rules {
  const merged = { ...DEFAULT_RULES, ...(raw && typeof raw === 'object' ? raw : {}) };
  const r = RulesSchema.safeParse(merged);
  return r.success ? r.data : DEFAULT_RULES;
}
