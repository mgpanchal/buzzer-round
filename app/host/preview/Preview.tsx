'use client';

import { useCallback, useEffect, useState } from 'react';
import type { GameView, ScreenView } from '@/lib/protocol';
import GameScene from '@/components/screen/GameScene';

export default function Preview({slides,screen}: {slides:{game:GameView;clues:string[]}[];screen:ScreenView}) {
  const [index,setIndex] = useState(0);
  const [step,setStep] = useState(0);
  const [scale,setScale] = useState(0);
  const {game,clues} = slides[index];
  const pick = useCallback((i:number) => {
    setStep(0);
    setIndex((i+slides.length)%slides.length);
  }, [slides.length]);
  useEffect(() => {
    const resize = () => setScale(Math.min(innerWidth/1280, (innerHeight-80)/720));
    const key = (e:KeyboardEvent) => {
      if (e.target instanceof HTMLSelectElement || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowRight') pick(index+1);
      if (e.key === 'ArrowLeft') pick(index-1);
      if (/^[1-8]$/.test(e.key)) pick((index < 40 ? Math.floor(index/8)*8 : 0)+Number(e.key)-1);
    };
    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('keydown',key);
    return () => {window.removeEventListener('resize',resize);window.removeEventListener('keydown',key);};
  },[index,pick]);
  const points = {...screen.points, correct: clues.length ? 30-step*10 : 10};
  const view = {...screen,points,game:{...game,text:[game.text,...clues.slice(0,step)].join('\n')}};
  return <main className="stageWrap">
    <div className={'stage'+(screen.calm?' calm':'')} style={{position:'absolute',left:'50%',top:'calc(50% - 40px)',transform:`translate(-50%,-50%) scale(${scale})`}}>
      <GameScene key={index} v={view} now={0}/>
    </div>
    <nav aria-label="Category preview" style={{position:'absolute',bottom:0,width:'100%',height:80,display:'flex',gap:14,alignItems:'center',justifyContent:'center',background:'var(--ink)',overflowX:'auto'}}>
      <span className="pill gold">Preview only</span>
      <button className="btn" onClick={()=>pick(index-1)}>← Back</button>
      <select className="btn" aria-label="Preview question" value={index} onChange={e=>pick(Number(e.target.value))}>
        {slides.map(({game:g},i)=><option key={i} value={i}>{g.tiebreak ? 'Tie '+g.noInRound : 'R'+g.roundNo+' · Q'+g.no}. {g.roundName}</option>)}
      </select>
      {clues.length>0 && <button className="btn" onClick={()=>setStep((step+1)%3)}>{step===2?'Reset clues':'Next clue'}</button>}
      <button className="btn gold" onClick={()=>pick(index+1)}>Next →</button>
      <span className="num">{index+1} / {slides.length}</span>
    </nav>
  </main>;
}
