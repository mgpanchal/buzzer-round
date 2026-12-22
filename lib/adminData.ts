import type { DatabaseSync } from 'node:sqlite';
import { replay, standings } from './game/engine';
import { listEvents, listShows, listTeams } from './store';

export interface ShowSummary {
  id: number;
  name: string;
  createdAt: string;
  endedAt: string | null;
  current: boolean;
  played: number;
  total: number;
  winner: string | null;
}

export function showSummaries(d: DatabaseSync, currentId: number): ShowSummary[] {
  const teams = new Map(listTeams(d).map((t) => [t.id, t.name]));
  return listShows(d).map((s) => {
    const st = replay(listEvents(d, s.id).filter((e) => !e.undone));
    const lead = st.teams.length ? standings(st).filter((t) => t.place === 1) : [];
    return {
      id: s.id, name: s.name, createdAt: s.createdAt, endedAt: s.endedAt, current: s.id === currentId,
      played: Object.keys(st.history).length, total: st.qs.length,
      winner: st.ended && lead.length ? lead.map((t) => teams.get(t.id) ?? t.id).join(' and ') : null,
    };
  });
}
