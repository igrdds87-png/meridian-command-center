import type * as repositories from '../../database/repositories';
import type { Intent } from './intentClassifier';
import type { parseWhen } from './dateTimeParser';
export type Repo = Pick<
  typeof repositories,
  | 'loadAllData'
  | 'saveReminderList'
  | 'saveReminder'
  | 'deleteReminder'
  | 'toggleReminderCompleted'
  | 'saveFinanceData'
>;
export type Entities = ReturnType<typeof parseWhen> & {
  title?: string;
  amount?: number;
  person?: string;
  listId?: string;
  route?: string;
};
export interface VoiceEngineResult {
  reply: string;
  speechText: string;
  understoodText: string;
  intent: Intent;
  entities: Entities;
  confidence: number;
  actionSummary?: string;
  undo?: () => Promise<void>;
  expectFollowUp?: boolean;
  needsConfirmation?: boolean;
  isError?: boolean;
  route?: string;
}
export type Outcome = Pick<VoiceEngineResult, 'reply' | 'actionSummary' | 'undo' | 'isError' | 'route'>;
export type Proposal = { summary: string; execute: () => Promise<Outcome> };
