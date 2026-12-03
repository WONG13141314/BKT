// Speed Duel: speed counts against each player's own usual time.
//
// A player's usual time on a question grows with its time limit (a hard
// question, with its longer limit, has a longer usual time), and is adjusted
// by how quick this player has been on their own earlier answers. Comparing
// each player with themselves keeps the duel fair between a quick and a slower
// pupil, and between pupils given questions of different difficulty.
//
// Where the usual time starts:
// - Free play, returning player: their own recent answers in earlier games
//   (unhinted, in time), each scaled to an easy question's time limit.
// - Free play, brand-new player: 40% of the question's time limit, a guess, so
//   their own answers move it quickly.
// - Study game, pupil: their own training-round times (easy questions), scaled
//   to the question's time limit, times a class factor per tier. The class
//   factor is learnt from every earlier pupil's in-game answers, so a wrong
//   guess about how much slower children are on harder questions is corrected
//   by real data rather than built into the duel.
// - Study game, shadow bot: its classmate's training times, scaled the same way
//   as the bot's answer times (no class factor). The bot's time and its usual
//   time then share one scale, so its speed ratio does not depend on that guess.

import type { DuelSpeedResult, GameState, PlayerState, SpeedBase } from '../game.types';
import {
  QUESTION_TIME_LIMITS, SPEED_COIN_MAX, SPEED_HISTORY_MIN, SPEED_PRIOR_WEIGHT, SPEED_PRIOR_WEIGHT_GUESS, SPEED_USUAL_SHARE,
} from '../game.constants';

/** One answer can move an estimate by at most this much (a factor of about 4.5 either way). */
const MAX_LOG_STEP = 1.5;
/** How many answers the class factor's starting value (no adjustment) is worth. */
export const CLASS_PRIOR_WEIGHT = 5;

type Tier = 1 | 2 | 3;
type Question = { timeLimit: number; difficulty: Tier };

const clampStep = (step: number) => Math.min(Math.max(step, -MAX_LOG_STEP), MAX_LOG_STEP);

export function isSpeedDuelGame(state: Pick<GameState, 'duelRules'>): boolean {
  return state.duelRules === 'speed';
}

export function medianMs(times: readonly number[]): number | null {
  const valid = times.filter((time) => Number.isFinite(time) && time > 0).sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const middle = Math.floor(valid.length / 2);
  return valid.length % 2 ? valid[middle] : (valid[middle - 1] + valid[middle]) / 2;
}

/** A training-round time (easy question) scaled to a question with this limit. */
function scaledToLimit(trainingMs: number, timeLimitSeconds: number): number {
  return trainingMs * (timeLimitSeconds / QUESTION_TIME_LIMITS[1]);
}

/** The usual time before this player's own in-game answers adjust it. */
function startingUsualMs(player: Pick<PlayerState, 'speedBase'>, question: Question): number {
  const base = player.speedBase;
  if (!base) return SPEED_USUAL_SHARE * question.timeLimit * 1_000;
  return scaledToLimit(base.trainingMedianMs, question.timeLimit) * (base.tierFactor[question.difficulty] ?? 1);
}

/**
 * How long this player usually takes on this question. Bots keep their
 * starting value; a learner's own answers pull it towards their pace.
 */
export function usualAnswerMs(player: PlayerState, question: Question): number {
  const answers = player.speedAnswers ?? 0;
  // A start from real answers is trusted more than the free-play guess.
  const weight = player.speedBase ? SPEED_PRIOR_WEIGHT : SPEED_PRIOR_WEIGHT_GUESS;
  const factor = Math.exp((player.speedLogSum ?? 0) / (answers + weight));
  const usual = startingUsualMs(player, question) * factor;
  // Never so short it cannot be beaten, never past the time limit.
  return Math.round(Math.min(Math.max(usual, 2_000), question.timeLimit * 1_000 * 0.9));
}

/**
 * The bookkeeping for one answer's time. Only a learner's own, unhinted,
 * in-time answer says how quick they are.
 */
export function rememberAnswerSpeed(
  player: PlayerState,
  answer: { timeMs: number | null; question: Question; timedOut: boolean; hinted: boolean }
): Partial<PlayerState> {
  if (player.isBot || player.autopilot || answer.timedOut || answer.hinted ||
      answer.timeMs === null || answer.timeMs <= 0) return {};
  const step = Math.log(answer.timeMs / startingUsualMs(player, answer.question));
  return {
    speedLogSum: (player.speedLogSum ?? 0) + clampStep(step),
    speedAnswers: (player.speedAnswers ?? 0) + 1,
  };
}

/** One earlier pupil's in-game answer, for the class factor. */
export interface SpeedSample {
  /** That pupil's training-round answer times. */
  trainingTimesMs: number[];
  difficulty: Tier;
  timeLimitSeconds: number;
  timeMs: number;
}

/**
 * How much slower (above 1) or quicker (below 1) pupils have been on each tier
 * than their training times suggest, from every earlier pupil's unhinted,
 * in-time answers. Shrunk towards 1 while there is little data.
 */
export function classSpeedFactors(samples: readonly SpeedSample[]): Record<Tier, number> {
  const sums: Record<Tier, number> = { 1: 0, 2: 0, 3: 0 };
  const counts: Record<Tier, number> = { 1: 0, 2: 0, 3: 0 };
  for (const sample of samples) {
    const median = medianMs(sample.trainingTimesMs);
    if (median === null || !(sample.timeMs > 0) || !(sample.difficulty in sums)) continue;
    sums[sample.difficulty] += clampStep(Math.log(sample.timeMs / scaledToLimit(median, sample.timeLimitSeconds)));
    counts[sample.difficulty] += 1;
  }
  const factor = (tier: Tier) => Math.exp(sums[tier] / (counts[tier] + CLASS_PRIOR_WEIGHT));
  return { 1: factor(1), 2: factor(2), 3: factor(3) };
}

/** A study player's starting point, or undefined (the free-play start) if there are no training times. */
export function speedBaseFor(trainingTimesMs: readonly number[] | undefined, tierFactor: Record<Tier, number>): SpeedBase | undefined {
  const median = medianMs(trainingTimesMs ?? []);
  return median === null ? undefined : { trainingMedianMs: Math.round(median), tierFactor };
}

/** One of a player's earlier answers, for their free-play starting point. */
export interface SpeedHistorySample {
  timeMs: number;
  timeLimitSeconds: number;
}

/**
 * Free play: a returning player's starting point from their recent answers in
 * earlier games, each scaled to an easy question's limit. Undefined (the 40%
 * guess) with fewer than SPEED_HISTORY_MIN answers.
 */
export function speedBaseFromHistory(samples: readonly SpeedHistorySample[] | undefined): SpeedBase | undefined {
  const easyEquivalent = (samples ?? [])
    .filter((s) => s.timeMs > 0 && s.timeLimitSeconds > 0)
    .map((s) => s.timeMs * (QUESTION_TIME_LIMITS[1] / s.timeLimitSeconds));
  if (easyEquivalent.length < SPEED_HISTORY_MIN) return undefined;
  return speedBaseFor(easyEquivalent, { 1: 1, 2: 1, 3: 1 });
}

/** A shadow bot: its classmate's training times, no class factor (see the header). */
export const SHADOW_TIER_FACTOR: Record<Tier, number> = { 1: 1, 2: 1, 3: 1 };

/**
 * Coins for one duel answer, from the bank:
 * - right: up to SPEED_COIN_MAX, falling to 0 at twice the usual time;
 * - wrong and quicker than usual (rushed): lose up to SPEED_COIN_MAX;
 * - wrong at the usual pace or slower, or out of time: nothing.
 */
export function duelSpeedResult(
  side: { isCorrect: boolean; timedOut: boolean; timeMs: number | null },
  usualMs: number
): DuelSpeedResult {
  if (side.timedOut || side.timeMs === null) return { ratio: null, coins: 0 };
  const ratio = side.timeMs / usualMs;
  const coins = side.isCorrect
    ? Math.round(SPEED_COIN_MAX * Math.min(Math.max(1 - ratio / 2, 0), 1))
    : -Math.round(SPEED_COIN_MAX * Math.min(Math.max(1 - ratio, 0), 1));
  return { ratio: Math.round(ratio * 1_000) / 1_000, coins: coins === 0 ? 0 : coins };
}
