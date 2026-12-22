import { beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDb } from './db';
import { checkQuestion, DEFAULT_OPTS, emptyQuestion, playMs, type MediaInfo } from './questions';
import { DEFAULT_RULES } from './rules';
import * as store from './store';
import { fillBank } from './testkit/bank';

let d: DatabaseSync;
beforeEach(() => {
  d = openDb(':memory:');
});
const text = (over = {}) => ({ ...emptyQuestion(1, 'text'), text: 'Which planet?', answer: 'Venus', ...over });

describe('question bank', () => {
  it('a new database has ready sample questions, only once', () => {
    expect(store.gameQuestions(d)).toHaveLength(10);
    expect(store.spareQuestions(d)).toHaveLength(2);
    expect(store.questionViews(d).every((q) => q.check.status === 'ready' && !q.check.warnings.length)).toBe(true);
  });

  it('only ready questions are played: no answer or no file keeps one out', () => {
    d.exec('DELETE FROM questions');
    store.createQuestion(d, text());
    store.createQuestion(d, text({ answer: '' }));
    store.createQuestion(d, { ...emptyQuestion(3, 'song'), text: 'Name it', answer: 'X' });
    expect(store.gameQuestions(d).map((q) => q.answer)).toEqual(['Venus']);
    expect(store.questionViews(d).map((q) => q.check.status)).toEqual(['ready', 'work', 'work']);
  });

  it('two people editing: the second save is refused, not lost or overwritten', () => {
    const q = store.createQuestion(d, text());
    expect(store.updateQuestion(d, q.id, text({ answer: 'Mars' }), q.version).ok).toBe(true);
    const r = store.updateQuestion(d, q.id, text({ answer: 'Pluto' }), q.version);
    expect(r).toMatchObject({ ok: false, current: { answer: 'Mars' } });
    expect(store.getQuestion(d, q.id)!.answer).toBe('Mars');
  });

  it('every change can be taken back, a delete too, under the same id', () => {
    const q = store.createQuestion(d, text({ also: ['Shukra'] }));
    store.updateQuestion(d, q.id, text({ answer: 'Mars', clue: 'Red' }));
    const [c] = store.listChanges(d, q.id);
    expect(c.summary).toBe('Answer, other right answers and clue changed');
    expect(store.undoChange(d, c.id)).toMatchObject({ id: q.id, answer: 'Venus', also: ['Shukra'] });
    expect(store.undoChange(d, c.id)).toBeNull(); // once
    store.deleteQuestion(d, q.id);
    expect(store.getQuestion(d, q.id)).toBeNull();
    expect(store.undoChange(d, store.listChanges(d, q.id)[0].id)).toMatchObject({ id: q.id, answer: 'Venus' });
  });

  it('order within a round; unknown ids are ignored and nothing is lost', () => {
    d.exec('DELETE FROM questions');
    const ids = ['a', 'b', 'c'].map((t) => store.createQuestion(d, text({ text: t })).id);
    store.orderRound(d, 1, [ids[2], 999, ids[0]]);
    expect(store.listQuestions(d).map((q) => q.text)).toEqual(['c', 'a', 'b']);
  });

  it('mixed order takes one of each type in turn, in five equal rounds, and plays everything once', () => {
    fillBank(d, 10);
    store.saveRules(d, { ...DEFAULT_RULES, order: 'mixed' });
    const g = store.gameQuestions(d);
    expect(g).toHaveLength(50);
    expect(new Set(g.map((q) => q.id)).size).toBe(50);
    expect(g.slice(0, 5).map((q) => q.kind)).toEqual(['text', 'dialogue', 'song', 'video', 'picture']);
    for (let r = 1; r <= 5; r++) expect(g.filter((q) => q.round === r)).toHaveLength(10);
  });

  it('a spare and a played question change places', () => {
    const a = store.gameQuestions(d)[3];
    const b = store.spareQuestions(d)[0];
    store.swapWithSpare(d, a.id, b.id);
    expect(store.gameQuestions(d)[3].id).toBe(b.id);
    expect(store.spareQuestions(d).some((q) => q.id === a.id)).toBe(true);
  });
});

describe('checks', () => {
  const m = (over: Partial<MediaInfo> = {}): MediaInfo => ({ id: 'x', kind: 'audio', name: 'a', mime: '', size: 1, durationMs: 60_000, width: 0, height: 0, createdAt: '', ...over });
  const song = (o = {}) => ({ ...emptyQuestion(3, 'song'), text: 'Name this song', answer: 'Zed', mediaId: 'x', opts: { ...DEFAULT_OPTS, ...o } });
  it('clips: wrong file type, a part past the end, too short, too long', () => {
    expect(checkQuestion(song({ startMs: 1000, endMs: 13_000 }), m()).status).toBe('ready');
    expect(checkQuestion(song(), m({ kind: 'image' })).problems[0]).toMatch(/needs audio or video/);
    expect(checkQuestion(song({ startMs: 1000, endMs: 90_000 }), m()).problems[0]).toMatch(/past the end/);
    expect(checkQuestion(song({ startMs: 5000, endMs: 5300 }), m()).problems[0]).toMatch(/shorter/);
    expect(checkQuestion(song(), m()).warnings[0]).toMatch(/Plays 60 s/);
    expect(checkQuestion(song(), null).problems[0]).toMatch(/missing/);
  });
  it('warns when the question gives its answer away, also in Hindi', () => {
    expect(checkQuestion(text({ text: 'Is Venus hot?' }), null).warnings[0]).toMatch(/can be read/);
    expect(checkQuestion(text({ text: 'शुक्र क्या है?', answer: 'शुक्र' }), null).warnings[0]).toMatch(/can be read/);
  });
  it('how long a part plays', () => {
    expect(playMs('song', { ...DEFAULT_OPTS, startMs: 2000, endMs: 12_000 }, m())).toBe(10_000);
    expect(playMs('picture', { ...DEFAULT_OPTS, reveal: 'all' }, m())).toBe(0);
    expect(playMs('picture', { ...DEFAULT_OPTS, reveal: 'tiles', revealMs: 24_000 }, m())).toBe(24_000);
  });
});
