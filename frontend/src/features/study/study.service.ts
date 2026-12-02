// Study session requests and the pupil's screen name.

import { apiDownload, apiFetch } from '../../shared/utils/api';
import type { MathChallenge } from '../game/types/game.types';

const NAME_KEY = 'mm.study-name';
const FEEDBACK_SENT_KEY = 'mm.study-feedback:';
const PLAN_KEY = 'mm.study-plan';

/** The settings of one study game, as the server gives them. */
export interface StudySettings {
  mode: 'SOLO' | 'MULTI';
  groupCode: string;
  groupSize: 3 | 4;
  session: number;
  orderPosition: 1 | 2;
}

/** What the pupil does next; decided by the server. */
export type StudyStep =
  | { step: 'TRAINING' }
  | { step: 'WAIT_TEACHER' }
  | { step: 'WAIT_GROUP'; ready: number; size: number }
  | { step: 'GAME'; study: StudySettings; isHost: boolean; roomCode: string | null }
  | { step: 'DONE' };

export type GameStep = Extract<StudyStep, { step: 'GAME' }>;

export interface ParticipantProgress {
  participantCode: string;
  accessKey: string;
  yearGroup: number;
  groupCode: string | null;
  trained: boolean;
  gamesFinished: number;
  feedbackGiven: number;
}

export interface StudyOverview {
  participants: ParticipantProgress[];
  groups: Array<{ code: string; session: number; firstMode: 'SOLO' | 'MULTI' }>;
}

export type PlayAgain = 'YES' | 'MAYBE' | 'NO';
export type SkillRating = 'TOO_EASY' | 'JUST_RIGHT' | 'TOO_HARD';
export type Preference = 'SOLO' | 'MULTI' | 'SAME';

/** Sent with the game-over message of a study game: what the feedback screen asks. */
export interface FeedbackForm {
  /** The game being rated. */
  gameRef: string;
  /** Skills this pupil was asked in the game. */
  skills: string[];
  /** True after the second study game: also ask which mode they liked more. */
  askPreference: boolean;
}

export interface FeedbackAnswers {
  gameRef: string;
  itemsVersion: string;
  /** Four faces, each 1 to 5. */
  enjoy: number[];
  playAgain: PlayAgain;
  /** `{ Overall }`: how hard the game's questions felt; empty when none were asked. */
  ratings: { Overall?: SkillRating };
  preference: Preference | null;
}

/** Progress through the training round and the question on screen, if any. */
export interface TrainingView {
  total: number;
  done: number;
  complete: boolean;
  question: MathChallenge | null;
}

export interface TrainingResult {
  isCorrect: boolean;
  timedOut: boolean;
  /** What belonged in the '?' box. */
  correctAnswer: string;
}

export const studyService = {
  /**
   * The name a pupil typed for this visit. It is kept in this browser tab only,
   * to show on screen. It is never sent to be saved.
   */
  getScreenName: (): string => sessionStorage.getItem(NAME_KEY) ?? '',

  setScreenName: (name: string): void => {
    const tidy = name.replace(/\s+/g, ' ').trim().slice(0, 16);
    if (tidy) sessionStorage.setItem(NAME_KEY, tidy);
    else sessionStorage.removeItem(NAME_KEY);
  },

  /** The pupil's next step in the session. */
  getStep: (): Promise<StudyStep> => apiFetch('/study/me'),

  /** The game the pupil is about to enter, kept for the lobby to read. */
  setPlan: (plan: GameStep): void => sessionStorage.setItem(PLAN_KEY, JSON.stringify(plan)),

  getPlan: (): GameStep | null => {
    try {
      return JSON.parse(sessionStorage.getItem(PLAN_KEY) ?? 'null') as GameStep | null;
    } catch {
      return null;
    }
  },

  /** Tell the group which room their classmates game is in. */
  announceRoom: (roomCode: string): Promise<unknown> => apiFetch('/study/room', {
    method: 'POST', body: JSON.stringify({ roomCode }),
  }),

  // ---- Researcher ----

  overview: (): Promise<StudyOverview> => apiFetch('/study/overview'),

  /** All study data as one ZIP of CSV files (researchers only). */
  exportData: () => apiDownload('/study/export'),

  createParticipants: (count: number, yearGroup: number): Promise<{ participants: unknown[] }> =>
    apiFetch('/study/participants', { method: 'POST', body: JSON.stringify({ count, yearGroup }) }),

  createGroups: (session: number): Promise<{ groups: string[] }> =>
    apiFetch('/study/groups', { method: 'POST', body: JSON.stringify({ session }) }),

  moveParticipant: (participantCode: string, groupCode: string | null): Promise<unknown> =>
    apiFetch('/study/groups/move', { method: 'POST', body: JSON.stringify({ participantCode, groupCode }) }),

  sendFeedback: (answers: FeedbackAnswers): Promise<{ saved: boolean }> => apiFetch('/study/feedback', {
    method: 'POST',
    body: JSON.stringify(answers),
  }),

  /** Remembered in this tab, so a reload after answering goes straight to the results. */
  markFeedbackSent: (gameRef: string): void => sessionStorage.setItem(FEEDBACK_SENT_KEY + gameRef, '1'),

  isFeedbackSent: (gameRef: string): boolean => sessionStorage.getItem(FEEDBACK_SENT_KEY + gameRef) === '1',

  /** The question on screen. Starts the round, or the next question, when needed. */
  showTraining: (): Promise<TrainingView> => apiFetch('/study/training', { method: 'POST' }),

  /** `selectedIndex` is null when the time ran out. */
  answerTraining: (
    challengeId: string, selectedIndex: number | null,
  ): Promise<TrainingView & { result: TrainingResult }> => apiFetch('/study/training/answer', {
    method: 'POST',
    body: JSON.stringify({ challengeId, selectedIndex }),
  }),
};
