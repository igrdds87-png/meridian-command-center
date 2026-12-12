import type { Entities, Proposal } from './engineTypes';
import type { Intent } from './intentClassifier';

export interface Turn {
  intent: Intent;
  entities: Entities;
  raw: string;
  slot?: 'title' | 'date' | 'time' | 'choice' | 'nome' | 'valor' | 'rename';
  choices?: string[];
  selected?: string;
  proposal?: Proposal;
}

export function conversationContext(ttlMs = 60000) {
  let pending: Turn | undefined;
  let expires = 0;
  return {
    set(turn: Turn, now: number) {
      pending = turn;
      expires = now + ttlMs;
    },
    take(now: number) {
      const turn = now < expires ? pending : undefined;
      pending = undefined;
      return turn;
    },
    clear() {
      pending = undefined;
    },
  };
}
