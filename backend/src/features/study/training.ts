// ============================================
// Training round (plan #8)
//
// Before the first study game every pupil answers the same short set: twelve
// easy questions, three for each skill, with no hints. It introduces the
// question screens the same way for everyone and gives the game a first
// estimate of each skill. The result is saved as the pupil's snapshot, which
// both study games start from.
//
// This file is the rules only: what is asked, how an answer is graded and what
// is recorded. It keeps no connection and no clock of its own.
// ============================================

import { ACTIVE_SKILL_NAMES, QUESTION_TIME_LIMITS, type SkillName } from '../game/game.constants';
import type { MathChallenge, PublicMathChallenge } from '../game/game.types';
import type { AttemptRecord } from '../game/game.persistence.types';
import { toPublicChallenge } from '../game/challenge.public';
import { answerAcceptedUntil } from '../game/engine/players';
import { generateQuestion } from '../../bkt/question.generator';
import { generateDistinctQuestion } from '../../bkt/question.fingerprint';
import { updateMastery } from '../../bkt/bkt.engine';
import { BKT_PARAMS_BY_DIFFICULTY, INITIAL_MASTERY } from '../../bkt/bkt.defaults';
import { generateLadderQuestion } from '../../bkt/question.ladder';
import { applyPlacementMove, startLadder, toLadderRecord, type LadderState } from '../../bkt/ladder';
import { firstPlacementLevel, nextPlacementLevel, type PlacementAnswer } from '../../bkt/placement';

/** Questions for each skill. Two answers unlock the medium tier, so three leaves one to spare. */
export const TRAINING_PER_SKILL = 3;
/** Every training question is easy: it is an introduction, not a test. */
export const TRAINING_DIFFICULTY = 1;

export interface TrainingState {
  version: 1;
  playerId: string;
  /** The skill of each question, in the order asked. */
  plan: SkillName[];
  /** Questions finished: answered or out of time. */
  done: number;
  /** The question on screen, with its answer. Stays on the server. */
  current: MathChallenge | null;
  mastery: Record<string, number>;
  /** Answers given in time, per skill. A timeout is not evidence. */
  attempts: Record<string, number>;
  correct: number;
  /** How long each in-time answer took. Shadow bots copy this pace later. */
  responseTimesMs: number[];
  recentFingerprints: string[];
  /**
   * Ladder placement (bkt/placement.ts): each skill's current level, which is
   * where its next question is asked. `mastery` and `attempts` then hold the
   * current level's values. Absent in rounds started on the original three tiers.
   */
  ladder?: LadderState;
  /** The placement answers so far, per skill (a timeout counts as wrong). */
  placement?: Record<string, PlacementAnswer[]>;
  startedAt: number;
  completedAt: number | null;
}

/** What the pupil's browser may see: progress and the question without its answer. */
export interface PublicTraining {
  total: number;
  done: number;
  complete: boolean;
  question: PublicMathChallenge | null;
}

export interface TrainingResult {
  isCorrect: boolean;
  timedOut: boolean;
  /** What belonged in the '?' box, shown after the answer is in. */
  correctAnswer: string;
}

/** The estimates both study games start from. */
export interface TrainingSnapshot {
  mastery: Record<string, number>;
  attempts: Record<string, number>;
  responseTimesMs: number[];
  /** Ladder placement; not a database column (rebuilt from the training answers when loaded). */
  ladder?: LadderState;
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const order = [...items];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/**
 * Three rounds, each holding every skill once in a mixed order. A pupil never
 * meets one skill three times in a row, and never knows which comes next.
 */
export function trainingPlan(random: () => number = Math.random): SkillName[] {
  return Array.from({ length: TRAINING_PER_SKILL }, () => shuffled(ACTIVE_SKILL_NAMES, random)).flat();
}

export function startTraining(playerId: string, now: number = Date.now()): TrainingState {
  return {
    version: 1,
    playerId,
    plan: trainingPlan(),
    done: 0,
    current: null,
    mastery: Object.fromEntries(ACTIVE_SKILL_NAMES.map((skill) => [skill, INITIAL_MASTERY])),
    attempts: Object.fromEntries(ACTIVE_SKILL_NAMES.map((skill) => [skill, 0])),
    correct: 0,
    responseTimesMs: [],
    recentFingerprints: [],
    ladder: Object.fromEntries(ACTIVE_SKILL_NAMES.map((skill) => [skill, startLadder(firstPlacementLevel())])),
    placement: Object.fromEntries(ACTIVE_SKILL_NAMES.map((skill) => [skill, []])),
    startedAt: now,
    completedAt: null,
  };
}

export function isTrainingComplete(state: TrainingState): boolean {
  return state.done >= state.plan.length;
}

/**
 * Put the next question on screen if none is waiting. The clock for a question
 * starts here, when the pupil asks for it, not while they are still reading
 * how the last one went.
 */
export function showNextQuestion(state: TrainingState, now: number = Date.now()): TrainingState {
  if (state.current || isTrainingComplete(state)) return state;
  const skill = state.plan[state.done];
  const level = state.ladder?.[skill]?.level;
  const generated = generateDistinctQuestion(
    () => level !== undefined
      ? generateLadderQuestion(skill, level, TRAINING_DIFFICULTY)
      : generateQuestion(skill, TRAINING_DIFFICULTY),
    state.recentFingerprints,
  );
  const current: MathChallenge = {
    // Also the id of the saved attempt, so a repeated save is recognised.
    id: crypto.randomUUID(),
    skillName: skill,
    difficulty: TRAINING_DIFFICULTY,
    questionData: generated.questionData,
    text: generated.text,
    options: generated.options,
    correctIndex: generated.correctIndex,
    context: 'WARMUP',
    timeLimit: QUESTION_TIME_LIMITS[TRAINING_DIFFICULTY],
    startedAt: now,
    fingerprint: generated.fingerprint,
    ...(level !== undefined ? { level } : {}),
  };
  return {
    ...state,
    current,
    recentFingerprints: [...state.recentFingerprints, generated.fingerprint].slice(-8),
  };
}

/** True once the question on screen can no longer be answered. */
export function isQuestionOver(state: TrainingState, now: number = Date.now()): boolean {
  return !!state.current && now >= answerAcceptedUntil(state.current);
}

/**
 * Grade the question on screen.
 *
 * `selectedIndex` is null when the time ran out. An answer that arrives after
 * the time limit (plus the short network allowance) counts as out of time too.
 * Returns null when `challengeId` is not the question on screen, so a late or
 * repeated request changes nothing.
 */
export function answerTraining(
  state: TrainingState,
  challengeId: string,
  selectedIndex: number | null,
  now: number = Date.now(),
): { state: TrainingState; attempt: AttemptRecord; result: TrainingResult } | null {
  const challenge = state.current;
  if (!challenge || challenge.id !== challengeId) return null;

  const valid = selectedIndex !== null && Number.isInteger(selectedIndex) &&
    selectedIndex >= 0 && selectedIndex < challenge.options.length;
  const accepted = valid && now < answerAcceptedUntil(challenge) ? selectedIndex : null;
  const timedOut = accepted === null;
  const isCorrect = accepted === challenge.correctIndex;
  const skill = challenge.skillName;
  const previousMastery = state.mastery[skill] ?? INITIAL_MASTERY;
  // Only an answer is evidence. Running out of time says little about the skill.
  const newMastery = timedOut
    ? previousMastery
    : updateMastery(previousMastery, isCorrect, BKT_PARAMS_BY_DIFFICULTY[TRAINING_DIFFICULTY]);
  const timeMs = Math.max(0, now - challenge.startedAt);

  const done = state.done + 1;
  let mastery = { ...state.mastery, [skill]: newMastery };
  let attempts = timedOut ? state.attempts : { ...state.attempts, [skill]: (state.attempts[skill] ?? 0) + 1 };
  let ladder = state.ladder;
  let placement = state.placement;

  // Placement: the next question's level while this skill has questions left,
  // then the level the skill starts the games at.
  const placed = state.ladder?.[skill];
  if (placed && challenge.level === placed.level) {
    const answers = [...(state.placement?.[skill] ?? []), { level: placed.level, isCorrect }];
    const remaining = state.plan.slice(state.done + 1).filter((s) => s === skill).length;
    const moved = applyPlacementMove(placed, { p: newMastery, attempts: attempts[skill] ?? 0 }, nextPlacementLevel(answers, remaining));
    mastery = { ...mastery, [skill]: moved.p };
    attempts = { ...attempts, [skill]: moved.attempts };
    ladder = { ...state.ladder, [skill]: moved.ladder };
    placement = { ...state.placement, [skill]: answers };
  }

  const next: TrainingState = {
    ...state,
    done,
    current: null,
    mastery,
    attempts,
    ...(ladder ? { ladder } : {}),
    ...(placement ? { placement } : {}),
    correct: state.correct + (isCorrect ? 1 : 0),
    responseTimesMs: timedOut ? state.responseTimesMs : [...state.responseTimesMs, timeMs],
    completedAt: done >= state.plan.length ? now : null,
  };

  return {
    state: next,
    attempt: {
      player: { playerId: state.playerId, isBot: false },
      // A training question belongs to no game.
      dbGameId: null,
      challenge,
      selectedIndex: accepted,
      timeMs,
      previousMastery,
      newMastery,
      isCorrect,
      ...(ladder?.[skill] ? { ladderAfter: toLadderRecord(ladder[skill], mastery[skill], attempts[skill] ?? 0) } : {}),
    },
    result: { isCorrect, timedOut, correctAnswer: challenge.options[challenge.correctIndex] ?? '' },
  };
}

export function toPublicTraining(state: TrainingState): PublicTraining {
  return {
    total: state.plan.length,
    done: state.done,
    complete: isTrainingComplete(state),
    question: state.current ? toPublicChallenge(state.current) : null,
  };
}

export function trainingSnapshot(state: TrainingState): TrainingSnapshot {
  return {
    mastery: { ...state.mastery },
    attempts: { ...state.attempts },
    responseTimesMs: [...state.responseTimesMs],
    ...(state.ladder ? { ladder: structuredClone(state.ladder) } : {}),
  };
}
