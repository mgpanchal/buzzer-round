import { z } from 'zod';

/**
 * The question bank: what Settings stores and edits. Shared by the server (validation, the show) and the
 * settings pages (live checks while typing), so both apply the same rules.
 */

export const KINDS = ['text', 'dialogue', 'song', 'video', 'picture'] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_LABEL: Record<Kind, string> = { text: 'Text', dialogue: 'Dialogue', song: 'Song', video: 'Video', picture: 'Picture' };
/** "The song stopped at 0:06". */
export const KIND_NOUN: Record<Kind, string> = { text: 'question', dialogue: 'dialogue', song: 'song', video: 'video', picture: 'picture' };

export type MediaKind = 'audio' | 'video' | 'image';
/** Which uploaded files a type can use. Dialogue and song clips may come from a video file (its sound only). */
export const KIND_MEDIA: Record<Kind, MediaKind[]> = {
  text: [],
  dialogue: ['audio', 'video'],
  song: ['audio', 'video'],
  video: ['video'],
  picture: ['image'],
};
export const isClip = (k: Kind) => k === 'dialogue' || k === 'song' || k === 'video';

export const TEXT_MAX = 120;
export const ANSWER_MAX = 60;
export const CLIP_MIN_MS = 1000;
export const CLIP_LONG_MS = 30_000;
export const ROUNDS = 5;
export const SPARE = 0;
export const TIEBREAK = ROUNDS + 1;

export interface MediaInfo {
  id: string;
  kind: MediaKind;
  name: string;
  mime: string;
  size: number;
  durationMs: number;
  width: number;
  height: number;
  createdAt: string;
}

export const REVEALS = ['all', 'tiles', 'zoom', 'blur'] as const;
export type Reveal = (typeof REVEALS)[number];

export interface MediaOpts {
  /** The part of the file that plays. Null = from the start / to the end. */
  startMs: number | null;
  endMs: number | null;
  fade: boolean;
  gainDb: number;
  /** Play the video without its sound. */
  muted: boolean;
  /** Cover the bottom of the video, where captions could give the answer away. */
  hideBottom: boolean;
  /** 'start': buzzers open with the first second (a press stops the clip). 'end': only after the clip. */
  buzzFrom: 'start' | 'end';
  /** Replays the host may give. Null = the number in Rules. */
  replays: number | null;
  /** With the answer, the clip carries on from where it stopped. */
  playRest: boolean;
  reveal: Reveal;
  revealMs: number;
  focusX: number;
  focusY: number;
}
export const DEFAULT_OPTS: MediaOpts = {
  startMs: null, endMs: null, fade: true, gainDb: 0, muted: false, hideBottom: false, buzzFrom: 'start', replays: null, playRest: true,
  reveal: 'all', revealMs: 24_000, focusX: 0.5, focusY: 0.5,
};

export interface Question {
  id: number;
  /** 1-5, or 0 for a spare. */
  round: number;
  pos: number;
  kind: Kind;
  text: string;
  answer: string;
  /** Small line under the answer on the projector. */
  sub: string;
  also: string[];
  clue: string;
  fact: string;
  note: string;
  /** Seconds to buzz; null = the round's time. */
  buzzSec: number | null;
  mediaId: string | null;
  opts: MediaOpts;
  version: number;
  updatedAt: string;
}

const line = (max: number, what: string) => z.string().max(max, `${what} is too long (at most ${max} characters)`).transform((s) => s.trim().replace(/\s+/g, ' '));
const ms = z.number().int().min(0).max(4 * 3600_000).nullable();

export const OptsSchema = z.object({
  startMs: ms, endMs: ms, fade: z.boolean(), gainDb: z.number().min(-12).max(12), muted: z.boolean(), hideBottom: z.boolean(),
  buzzFrom: z.enum(['start', 'end']), replays: z.number().int().min(0).max(5).nullable(), playRest: z.boolean(),
  reveal: z.enum(REVEALS), revealMs: z.number().int().min(2000).max(60_000), focusX: z.number().min(0).max(1), focusY: z.number().min(0).max(1),
});

export const QuestionInputSchema = z.object({
  round: z.number().int().min(0).max(ROUNDS),
  kind: z.enum(KINDS),
  text: line(200, 'The question'),
  answer: line(100, 'The answer'),
  sub: line(100, 'The small line'),
  also: z.array(z.string().max(60)).max(12),
  clue: line(80, 'The clue'),
  fact: line(300, 'The fun fact'),
  note: line(300, 'The host note'),
  buzzSec: z.number().int().min(5).max(300).nullable(),
  mediaId: z.string().max(40).nullable(),
  opts: OptsSchema,
});
export type QuestionInput = z.infer<typeof QuestionInputSchema>;

export function emptyQuestion(round: number, kind: Kind): QuestionInput {
  return { round, kind, text: '', answer: '', sub: '', also: [], clue: '', fact: '', note: '', buzzSec: null, mediaId: null, opts: { ...DEFAULT_OPTS, reveal: kind === 'picture' ? 'tiles' : 'all' } };
}

/** How long the chosen part plays. A picture "plays" for as long as it takes to appear. */
export function playMs(kind: Kind, opts: MediaOpts, media: Pick<MediaInfo, 'durationMs'> | null): number {
  if (kind === 'text' || !media) return 0;
  if (kind === 'picture') return opts.reveal === 'all' ? 0 : opts.revealMs;
  const start = Math.max(0, opts.startMs ?? 0);
  return Math.max(0, Math.min(opts.endMs ?? media.durationMs, media.durationMs || Infinity) - start);
}

/** For comparing answers and finding doubles: no accents, case, spaces or dots. Hindi letters are kept. */
export function plain(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
}

export type Status = 'ready' | 'work' | 'empty';
export interface Check {
  status: Status;
  /** Must be fixed: the question stays out of the show until then. */
  problems: string[];
  /** Worth a look, but it can be played. */
  warnings: string[];
}

export function checkQuestion(q: Pick<QuestionInput, 'kind' | 'text' | 'answer' | 'mediaId' | 'opts' | 'sub'>, media: MediaInfo | null): Check {
  const problems: string[] = [];
  const warnings: string[] = [];
  const text = q.text.trim();
  const answer = q.answer.trim();
  if (!text && !answer && !q.mediaId) return { status: 'empty', problems: ['Nothing written yet'], warnings };
  if (!text) problems.push('Write the question');
  else if (text.length > TEXT_MAX) warnings.push(`The question is ${text.length} characters. Over ${TEXT_MAX} gets small on the projector`);
  if (!answer) problems.push('Write the correct answer');
  else {
    if (answer.length > ANSWER_MAX) warnings.push(`The answer is ${answer.length} characters. Over ${ANSWER_MAX} gets small on the projector`);
    if (text && plain(answer).length >= 3 && plain(text).includes(plain(answer))) warnings.push('The answer can be read in the question');
  }
  const needs = KIND_MEDIA[q.kind];
  if (needs.length) {
    const what = KIND_NOUN[q.kind];
    if (!q.mediaId) problems.push(`Upload the ${what}`);
    else if (!media) problems.push(`The ${what} file is missing. Upload it again`);
    else if (!needs.includes(media.kind)) problems.push(`A ${what} question needs ${needs.map((n) => (n === 'image' ? 'a picture' : n)).join(' or ')}, not ${media.kind}`);
    else if (media.kind !== 'image') {
      const start = q.opts.startMs ?? 0;
      const end = q.opts.endMs ?? media.durationMs;
      if (media.durationMs > 0 && (start >= media.durationMs || end > media.durationMs + 100)) problems.push('The start or end is past the end of the file');
      else if (end - start < CLIP_MIN_MS) problems.push('The part that plays is shorter than 1 second');
      else if (end - start > CLIP_LONG_MS) warnings.push(`Plays ${Math.round((end - start) / 1000)} s. 5 to 20 s works best`);
    }
  }
  return { status: problems.length ? 'work' : 'ready', problems, warnings };
}

export const fmtTime = (msv: number, tenths = false) => {
  const s = Math.max(0, msv) / 1000;
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return tenths ? `${m}:${r.toFixed(1).padStart(4, '0')}` : `${m}:${String(Math.floor(r)).padStart(2, '0')}`;
};
