import type { DatabaseSync } from 'node:sqlite';
import { emptyQuestion, KINDS, type Kind, type MediaOpts } from '../questions';
import * as store from '../store';

/** A made-up question bank for tests: every answer is a word that appears nowhere else, so leaks are easy to spot. */
export function fillBank(d: DatabaseSync, perRound = 10, opts: Partial<MediaOpts> = {}, kindOf: (round: number) => Kind = (r) => KINDS[r - 1]) {
  d.exec('DELETE FROM questions');
  let n = 0;
  for (let round = 0; round <= 5; round++) {
    for (let i = 0; i < (round === 0 ? 5 : perRound); i++) {
      const kind = round === 0 ? 'text' : kindOf(round);
      n++;
      const q = { ...emptyQuestion(round, kind), text: `Sample question ${n}?`, answer: `Zanswer${n}q`, sub: `Zsub${n}q`, clue: `Clue ${n}`, fact: `Zfact${n}q` };
      q.opts = { ...q.opts, ...opts };
      if (kind !== 'text') {
        const mk = kind === 'picture' ? 'image' : kind === 'video' ? 'video' : 'audio';
        const id = store.newMediaId();
        store.addMedia(d, { id, kind: mk, name: `secret ${q.answer}.bin`, file: `${id}.bin`, mime: 'x/y', size: 1000, sha256: id, durationMs: mk === 'image' ? 0 : 12_000, width: 100, height: 100 });
        q.mediaId = id;
      }
      store.createQuestion(d, q);
    }
  }
}
