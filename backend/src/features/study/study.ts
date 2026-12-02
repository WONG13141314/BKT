// ============================================
// Study mode
//
// A study game is a normal game with a few extra rules, switched on for one
// room at a time. Public play never sets these, so it works as before.
// Everything a study rule needs to know is here: who counts as a participant,
// what a study room is, and when it may start.
// ============================================

import { z } from 'zod';

/** Who the pupil plays against: computer opponents or classmates. */
export type GameMode = 'SOLO' | 'MULTI';

/** Why a game stopped. Saved with the game so interrupted games can be counted. */
export type GameEndReason = 'FINISHED' | 'TIME_UP' | 'DISCONNECTED' | 'ERROR';

/** The study settings of one room. Present only on study rooms and study games. */
export interface StudySettings {
  mode: GameMode;
  /** The pupil's group, for example G07. */
  groupCode: string;
  /** Pupils in the group: 4, or 3 when a class does not divide by four. Never 2. */
  groupSize: 3 | 4;
  /** Which class session this game belongs to, counted from 1. */
  session: number;
  /** 1 for a pupil's first study game, 2 for the second (play order is balanced). */
  orderPosition: 1 | 2;
}

export const PARTICIPANT_CODE = /^P\d{3,4}$/;
export const GROUP_CODE = /^G\d{2,3}$/;
/** Letters and digits that are hard to mix up on a printed card (no I, O, 0, 1). */
export const ACCESS_KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ACCESS_KEY_LENGTH = 4;
/** The most participants one request may create: two large classes. */
export const MAX_PARTICIPANTS_PER_REQUEST = 80;

export const studySettingsSchema = z.object({
  mode: z.enum(['SOLO', 'MULTI']),
  groupCode: z.string().regex(GROUP_CODE, 'Group code looks like G01'),
  groupSize: z.union([z.literal(3), z.literal(4)]),
  session: z.number().int().min(1).max(99),
  orderPosition: z.union([z.literal(1), z.literal(2)]),
});

/** Upper-cased so a pupil never fails to enter over capitalisation. */
export const participantSignInSchema = z.object({
  code: z.string().trim().toUpperCase().regex(PARTICIPANT_CODE, 'Enter the code on your card, like P012'),
  key: z.string().trim().toUpperCase().length(ACCESS_KEY_LENGTH, 'Enter the 4 letters on your card'),
});

export const createParticipantsSchema = z.object({
  count: z.number().int().min(1).max(MAX_PARTICIPANTS_PER_REQUEST),
  yearGroup: z.union([z.literal(4), z.literal(5), z.literal(6)]),
});

/**
 * Which wording of the four enjoyment items the pupil saw: the Intrinsic
 * Motivation Inventory's interest/enjoyment items (see the feedback screen).
 * Kept equal to the browser's value; the version is saved with every answer.
 */
export const FEEDBACK_ITEMS_VERSION = 'imi-ie-v1';

const face = z.number().int().min(1).max(5);
const rating = z.enum(['TOO_EASY', 'JUST_RIGHT', 'TOO_HARD']).optional();

/** One pupil's answers on the feedback screen. */
export const feedbackSchema = z.object({
  /** The game being rated: the reference sent with the game-over message. */
  gameRef: z.string().min(1).max(100),
  itemsVersion: z.string().min(1).max(40),
  /** Four faces, each 1 (not at all true) to 5 (very true). */
  enjoy: z.tuple([face, face, face, face]),
  playAgain: z.enum(['YES', 'MAYBE', 'NO']),
  /**
   * One rating for the whole game: how hard its questions were. Left out when
   * the pupil met no question. (Kept in `ratings` so no table change is needed.)
   */
  ratings: z.strictObject({
    Overall: rating,
  }),
  /** Asked after the second study game only. */
  preference: z.enum(['SOLO', 'MULTI', 'SAME']).nullable().optional(),
});

export type FeedbackInput = z.infer<typeof feedbackSchema>;

/** What a pupil's browser needs to show the feedback screen for one game. */
export interface FeedbackForm {
  gameRef: string;
  /** Skills this pupil was asked in this game, for the "how were the questions?" row. */
  skills: string[];
  /** True after the second study game: also ask which mode they liked more. */
  askPreference: boolean;
}

// ---- Groups and the order of play (plan #17) ----

export const createGroupsSchema = z.object({ session: z.number().int().min(1).max(99) });

export const moveParticipantSchema = z.object({
  participantCode: z.string().trim().toUpperCase().regex(PARTICIPANT_CODE),
  /** Null takes the pupil out of every group. */
  groupCode: z.string().trim().toUpperCase().regex(GROUP_CODE).nullable(),
  note: z.string().trim().max(200).optional(),
});

export const studyRoomSchema = z.object({ roomCode: z.string().trim().toUpperCase().regex(/^[A-Z2-9]{6}$/) });

/**
 * How to split `count` pupils into groups of four, using groups of three when
 * the class does not divide by four, and never a group of two. Null when no
 * such split exists (1, 2 or 5 pupils).
 */
export function groupSizes(count: number): number[] | null {
  const threes = [0, 3, 2, 1][count % 4];
  const fours = (count - threes * 3) / 4;
  if (count < 3 || fours < 0) return null;
  return [...Array(fours).fill(4), ...Array(threes).fill(3)];
}

/** What the server knows about one pupil's place in the study. */
export interface StudyFacts {
  participantCode: string;
  /** The pupil has finished the training round. */
  trained: boolean;
  group: {
    code: string; session: number; firstMode: GameMode;
    /** Members, lowest code first. The first opens the room of a classmates game. */
    members: string[];
    /** How many members have finished the training round. */
    trainedCount: number;
  } | null;
  /** Order positions (1, 2) of this pupil's finished study games in this group. */
  finishedPositions: number[];
  /** Order position → room code of the group's classmates game, once it is open. */
  roomCodes: Record<number, string>;
}

/** What the pupil does next. */
export type StudyStep =
  | { step: 'TRAINING' }
  | { step: 'WAIT_TEACHER' }
  | { step: 'WAIT_GROUP'; ready: number; size: number }
  | { step: 'GAME'; study: StudySettings; isHost: boolean; roomCode: string | null }
  | { step: 'DONE' };

/**
 * The one place that decides a pupil's next step: training round, then wait
 * for the whole group, then the two games in the group's order, then done.
 */
export function nextStudyStep(facts: StudyFacts): StudyStep {
  if (!facts.trained) return { step: 'TRAINING' };
  const group = facts.group;
  // No group yet, or one the wrong size after a move: the teacher sorts it out.
  if (!group || (group.members.length !== 3 && group.members.length !== 4)) return { step: 'WAIT_TEACHER' };
  const size = group.members.length as 3 | 4;
  // Shadow bots and a fair start both need everyone's snapshot first.
  if (group.trainedCount < size) return { step: 'WAIT_GROUP', ready: group.trainedCount, size };

  const orderPosition = ([1, 2] as const).find((position) => !facts.finishedPositions.includes(position));
  if (!orderPosition) return { step: 'DONE' };
  const other: GameMode = group.firstMode === 'SOLO' ? 'MULTI' : 'SOLO';
  const mode = orderPosition === 1 ? group.firstMode : other;
  return {
    step: 'GAME',
    study: { mode, groupCode: group.code, groupSize: size, session: group.session, orderPosition },
    // Everyone opens their own single-player room; one member opens the shared one.
    isHost: mode === 'SOLO' || group.members[0] === facts.participantCode,
    roomCode: mode === 'MULTI' ? facts.roomCodes[orderPosition] ?? null : null,
  };
}

export type ParticipantSignInInput = z.infer<typeof participantSignInSchema>;
export type CreateParticipantsInput = z.infer<typeof createParticipantsSchema>;

/** P001, P002 … P999, P1000. */
export function participantCode(number: number): string {
  return `P${String(number).padStart(3, '0')}`;
}

/** G01, G02 … */
export function groupCode(number: number): string {
  return `G${String(number).padStart(2, '0')}`;
}

export function newAccessKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(ACCESS_KEY_LENGTH));
  return Array.from(bytes, (byte) => ACCESS_KEY_ALPHABET[byte % ACCESS_KEY_ALPHABET.length]).join('');
}

/**
 * A name typed by a pupil, for showing on screen only. It is never written to
 * the database. Anything unusable falls back to the pupil's code.
 */
export function screenName(typed: unknown, fallback: string): string {
  if (typeof typed !== 'string') return fallback;
  const name = typed.replace(/\s+/g, ' ').trim().slice(0, 16);
  return name.length >= 2 ? name : fallback;
}

/** The mix of seats a study game must have before it may start. */
export function requiredSeats(study: StudySettings): { pupils: number; bots: number } {
  // The same number of opponents in both modes, so the modes differ only in
  // who the opponents are.
  return study.mode === 'SOLO'
    ? { pupils: 1, bots: study.groupSize - 1 }
    : { pupils: study.groupSize, bots: 0 };
}

/**
 * Why a study room cannot start yet, in words for the screen, or null when the
 * seats are right. Readiness is checked separately, as for any room.
 */
export function studySeatProblem(study: StudySettings, pupils: number, bots: number): string | null {
  const need = requiredSeats(study);
  if (study.mode === 'SOLO') {
    if (pupils !== 1) return 'A single-player study game has one pupil only.';
    if (bots !== need.bots) return `This game needs ${need.bots} computer players.`;
    return null;
  }
  if (bots > 0) return 'A classmates study game has no computer players.';
  if (pupils !== need.pupils) return `This game needs all ${need.pupils} pupils in the group.`;
  return null;
}
