import { expect, it, vi } from 'vitest';
import { makeRng } from './game/netsim';
import { Deck, gameThree } from './gameThree';
import type { Command, ScreenView } from './protocol';
import * as store from './store';
import { Venue } from './testkit/venue';

it('rotates eight categories, hides future clues and scores the active clue after a rebound', () => {
  vi.stubEnv('BUZZER_SESSION_SECRET', 'venue-test-secret-0123456789abcdefghijklmnop');
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','setInterval','clearInterval','Date']});
  const deck = Deck.parse(['emoji','text','vowel','clue','odd','text','text','seq','text'].map((kind,i) => ({
    name: 'Section '+i, how: 'Guess', kind,
    qs: Array(i===8 ? 3 : 5).fill({
      lines: kind==='clue' ? ['First','Secret second','Secret third'] : kind==='odd' ? ['a','b','c','a4'] : ['Prompt'],
      answer: kind==='odd' ? 'a' : 'Secret answer', note: '',
    }),
  })));
  const v = new Venue(makeRng(5), {
    phoneLinks: [{up:30,down:30,jitter:0,spikeP:0,spike:[0,0],lossP:0}],
    bank(d) {
      store.appendEvent(d,store.currentShowId(d),1,Date.now(), {
        type:'START', teams:store.listTeams(d).map(t=>t.id), ...gameThree(deck,store.getRules(d)),
      });
    },
  });
  const run = (ms: number) => vi.advanceTimersByTime(ms);
  const cmd = (c: Command) => {
    const id = v.cmd(c);
    run(2000);
    expect(v.host.acks.get(id)).toMatchObject({ok:true});
  };
  const view = () => v.screen.view as ScreenView;
  try {
    run(16000);
    v.hub.refreshData();
    expect(v.hostView().total).toBe(40);
    expect(v.hostView().spares).toBe(3);
    cmd({k:'next'});
    expect(view().program).toBe('game');
    expect(view().game).toMatchObject({
      phase:'ready', roundName:'Section 0', instruction:'Guess', text:'Prompt',
      answer:null, armAt:null, endsAt:null,
    });
    cmd({k:'load',idx:8});
    expect(view().program).toBe('game');
    expect(view().game?.text).toBe('First');
    expect(JSON.stringify(view())).not.toContain('Secret');
    cmd({k:'load',idx:39});
    expect(view().game?.tiebreak).toBe(false);
    const topics = v.state.qs.map(q => q.topic);
    for (let round = 0; round < 5; round++) {
      const row = topics.slice(round*8, round*8+8);
      expect(new Set(row).size).toBe(8);
      if (round) expect(row[0]).not.toBe(topics[round*8-1]);
    }
    for (let slot = 0; slot < 8; slot++) {
      expect(new Set(topics.filter((_,i) => i%8 === slot)).size).toBe(5);
    }
    expect(new Set(v.state.qs.map(q=>q.id)).size).toBe(40);
    expect(v.state.qs.map(q => q.round)).toEqual(Array.from({length:40}, (_,i) => 1+Math.floor(i/8)));
    cmd({k:'load',idx:3});
    cmd({k:'go',force:true});
    expect(view().points.correct).toBe(30);
    expect(JSON.stringify(view())).not.toContain('Secret');
    v.phones[0].press();
    run(2000);
    cmd({k:'wrong'});
    expect(v.state.teams[0].score).toBe(-5);
    cmd({k:'clue',force:true});
    expect(view().game?.text).toBe('First\nSecret second');
    expect(view().points.correct).toBe(20);
    expect(v.state.cur?.locked).toContain(v.state.teams[0].id);
    cmd({k:'clue'});
    expect(view().points.correct).toBe(10);
    v.phones[1].press();
    run(2000);
    cmd({k:'correct'});
    expect(JSON.stringify(view())).not.toContain('Secret answer');
    cmd({k:'reveal'});
    expect(v.state.teams[1].score).toBe(10);
    expect(view().game?.answer?.text).toBe('Secret answer');
  } finally {
    v.stop();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});
