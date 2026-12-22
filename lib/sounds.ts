import { z } from 'zod';

/** The show's sound moments. Each plays the built-in sound, an uploaded file, or nothing. Set in Settings → Sounds. */
export const MOMENTS = [
  { id: 'title', name: 'Title music', when: 'Loops on the title screen', group: 'Before the show', loop: true },
  { id: 'test', name: 'Buzzer connected or tested', when: 'When a phone joins or passes the test', group: 'Before the show', loop: false },
  { id: 'go', name: 'Question appears', when: 'On Go, for text and picture questions', group: 'During a question', loop: false },
  { id: 'clock', name: 'Clock music', when: 'While the buzzers are open (not during clips)', group: 'During a question', loop: true },
  { id: 'ticks', name: 'Last 5 seconds', when: 'The final ticks', group: 'During a question', loop: false },
  { id: 'timeup', name: 'Time is up', when: 'Nobody pressed in time', group: 'During a question', loop: false },
  { id: 'list', name: 'The list comes up', when: 'Buzzing is over: 1, 2, 3, 4', group: 'Buzz and answer', loop: false },
  { id: 'wrong', name: 'Wrong', when: 'You press Wrong', group: 'Buzz and answer', loop: false },
  { id: 'correct', name: 'Answer shown: right', when: 'You show the answer and a team scores', group: 'Buzz and answer', loop: false },
  { id: 'reveal', name: 'Answer shown: nobody got it', when: 'You show the answer and nobody scores', group: 'Buzz and answer', loop: false },
  { id: 'scores', name: 'Scoreboard', when: 'The scoreboard comes up', group: 'Scores and finale', loop: false },
  { id: 'champions', name: 'Champions', when: 'The winners are crowned', group: 'Scores and finale', loop: false },
] as const;
export type MomentId = (typeof MOMENTS)[number]['id'];
export const MOMENT_IDS = MOMENTS.map((m) => m.id) as [MomentId, ...MomentId[]];

export const SoundSchema = z.object({
  mode: z.enum(['builtin', 'file', 'silent']),
  mediaId: z.string().max(40).nullable(),
  name: z.string().max(160),
});
export type SoundSetting = z.infer<typeof SoundSchema>;
export type SoundMap = Partial<Record<MomentId, SoundSetting>>;

export function parseSounds(raw: unknown): SoundMap {
  const out: SoundMap = {};
  if (raw && typeof raw === 'object') {
    for (const id of MOMENT_IDS) {
      const r = SoundSchema.safeParse((raw as Record<string, unknown>)[id]);
      if (r.success) out[id] = r.data;
    }
  }
  return out;
}
