// Runtime-independent research row construction for the Cloudflare game runtime.
import { QUESTION_TIMING_POLICY_VERSION } from './game.constants';
import { getAdjustedParams } from '../../bkt/bkt.selector';
import { BKT_PARAMS_VERSION } from '../../bkt/bkt.defaults';
import { QUESTION_CONTENT_VERSION } from '../../bkt/question.generator';
import { predictCorrectProbability } from '../../bkt/bkt.engine';
import type { GameState, PlayerState } from './game.types';
import type { GameEndReason } from '../study/study';
import type { AttemptRecord } from './game.persistence.types';
import { LADDER_CONTENT_VERSION } from '../../bkt/question.ladder';
import { DEFAULT_LADDER_RULES, LADDER_VERSION } from '../../bkt/ladder';

/**
 * The model's own prediction, made *before* it saw the answer:
 *
 *   P(correct) = P(L)·(1 − P(S)) + (1 − P(L))·P(G)
 *
 * This is the single most important column in the table. Compared against
 * `isCorrect` across many attempts it yields the AUC/RMSE that demonstrate the
 * engine actually models the learner. It exists only at answer time — once
 * mastery updates it is unrecoverable, which is why it is written here and not
 * derived later.
 */
function predictPCorrect(pMastery: number, difficulty: 1 | 2 | 3): number {
  return predictCorrectProbability(pMastery, getAdjustedParams(difficulty));
}


/** Bots and autopilot turns are not learner evidence. */
export function isRecordablePlayer(player: Pick<PlayerState, 'isBot' | 'autopilot'>): boolean {
  return !player.isBot && player.autopilot !== true;
}

/**
 * The name written to the database for a seat. A study participant is saved by
 * code: the name the pupil typed is for the screen only and must not be stored.
 */
export function savedSeatName(player: PlayerState): string {
  return player.participantCode ?? player.name;
}

/**
 * Why a finished game stopped.
 *
 * A game is never cut short when pupils leave: bots take the empty seats and
 * play it out. If no pupil was present at the end, the result is the bots' and
 * not the pupils', so the game is recorded as DISCONNECTED.
 */
export function gameEndReason(state: GameState): GameEndReason {
  const pupils = state.players.filter((player) => !player.isBot);
  if (pupils.length > 0 && pupils.every((player) => player.autopilot === true)) return 'DISCONNECTED';
  return state.endReason ?? 'FINISHED';
}


/**
 * Build the exact `QuestionAttempt` row for one answer. Pure — everything except
 * `opportunityIndex` (which the database supplies) is decided here, so the shape
 * of the research data can be verified without a database.
 */
export function buildAttemptData(
  record: AttemptRecord,
  skillId: string,
  opportunityIndex: number,
  answeredAt: Date
) {
  const { player, dbGameId, challenge, selectedIndex, timeMs, previousMastery, newMastery, isCorrect } =
    record;

  return {
    playerId: player.playerId,
    skillId,
    gameId: dbGameId,
    difficulty: challenge.difficulty,
    context: challenge.context,
    // The *unredacted* question. Phase 1 keeps answers out of browsers; this is
    // a server-side research table and needs the exact item that was shown.
    questionData: {
      ...challenge.questionData,
      // Which question bank and which BKT parameters scored this attempt, so
      // data from before a change can be told apart in analysis.
      contentVersion: challenge.level !== undefined ? LADDER_CONTENT_VERSION : QUESTION_CONTENT_VERSION,
      bktParamsVersion: BKT_PARAMS_VERSION,
      // Ladder BKT: the digit level, the tier inside it, the rules in force and
      // the player's whole ladder for this skill after the answer. Loading a
      // player's levels reads the latest of these, so no table changes.
      ...(challenge.level !== undefined ? { ladder: {
        version: LADDER_VERSION,
        level: challenge.level,
        tier: challenge.difficulty,
        rules: DEFAULT_LADDER_RULES,
        after: record.ladderAfter ?? null,
      } } : {}),
      timingPolicy: {
        version: QUESTION_TIMING_POLICY_VERSION,
        timeLimitSeconds: challenge.timeLimit,
        startedAt: challenge.startedAt,
        expiresAt: challenge.startedAt + challenge.timeLimit * 1_000,
      },
      hintUsage: {
        // v2: hints name the visible numbers and the next step (was a generic strategy).
        version: 'worked-step-v2',
        requestedAt: challenge.hintRequestedAt ?? null,
        timeFromStartMs: challenge.hintRequestedAt === undefined
          ? null : Math.max(0, challenge.hintRequestedAt - challenge.startedAt),
      },
      // A Speed Duel answer: the usual time, speed ratio, coins and who won.
      // Kept with the question, like the timing policy, so no table changes.
      ...(record.speedDuel ? { speedDuel: record.speedDuel } : {}),
    },
    correctAnswer: challenge.options[challenge.correctIndex] ?? '',
    // Null is explicit no-answer evidence. Flag it rather than dropping it: a
    // timeout is often "didn't know", but can also be a closed laptop.
    selectedAnswer: selectedIndex === null ? null : challenge.options[selectedIndex] ?? null,
    isCorrect,
    timedOut: selectedIndex === null,
    timeMs: Number.isFinite(timeMs) ? Math.max(0, Math.round(timeMs)) : null,
    // One voluntary cue. Zero means no help was requested for this attempt.
    hintLevel: challenge.hintRequestedAt === undefined ? 0 : 1,
    pMasteryBefore: previousMastery,
    pMasteryAfter: newMastery,
    predictedPCorrect: predictPCorrect(previousMastery, challenge.difficulty),
    opportunityIndex,
    answeredAt,
  };
}
