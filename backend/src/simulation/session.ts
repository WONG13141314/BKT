// One simulated pupil's study session (plan #19): a training round of easy
// questions, then two games that both start from the training snapshot, as in
// the real study. Skill choice, tiers, BKT updates and evidence rules come from
// the game's own code; only the pupil is simulated.
import { initializeGameState } from '../features/game/engine/setup';
import { applyAnswerToPlayer, rememberIssuedQuestion, updatePlayerMastery } from '../features/game/engine/players';
import { selectChallenge } from '../bkt/bkt.selector';
import { getAdjustedParams } from '../bkt/bkt.selector';
import { predictCorrectProbability, updateMastery } from '../bkt/bkt.engine';
import { BKT_PARAMS_BY_DIFFICULTY, INITIAL_MASTERY } from '../bkt/bkt.defaults';
import { MAX_HINTS_PER_MATCH, SKILL_NAMES, type SkillName } from '../features/game/game.constants';
import type { MathChallenge, PlayerState } from '../features/game/game.types';
import { practise, shuffle, trueCorrectChance, type Random, type SimPupil, type Tier } from './learners';
import type { GameContext, QuestionMix } from './questionMix';

/** How the game picks the tier: the real BKT selector, always medium, or an oracle that knows the pupil. */
export type Policy = 'bkt' | 'fixed' | 'oracle';

export interface SessionConfig {
  policy: Policy;
  /** Training-round questions per skill (the study uses 3). */
  warmupPerSkill: number;
  /** Questions per pupil in each game, on average. Each game's own count varies as a real game's does. */
  questionsPerGame: number;
  /** Chance a pupil asks for a hint while they have hints left. */
  hintRate: number;
  /** Chance a pupil runs out of time. */
  timeoutRate: number;
}

export const STUDY_DESIGN: Omit<SessionConfig, 'policy'> = {
  warmupPerSkill: 3, questionsPerGame: 10, hintRate: 0.08, timeoutRate: 0.04,
};

/** The success rate the oracle aims for: the middle of RQ1's 60–85% range. */
export const ORACLE_TARGET = 0.725;

export interface SimAttempt {
  pupilId: string;
  phase: 'training' | 'game1' | 'game2';
  context: GameContext | 'WARMUP';
  skill: SkillName;
  tier: Tier;
  correct: boolean;
  timedOut: boolean;
  hinted: boolean;
  /** Counts as evidence: answered in time without a hint (the game's rule). */
  independent: boolean;
  /** The game's predicted chance of a right answer, before the answer. */
  predicted: number;
  masteryBefore: number;
  masteryAfter: number;
  /** The true chance of a right answer, for checks. */
  trueChance: number;
  /** Order of this attempt in the session, from 0. */
  order: number;
}

export interface SessionResult {
  attempts: SimAttempt[];
  snapshot: { mastery: Record<string, number>; attempts: Record<string, number> };
}

export function drawContext(mix: QuestionMix, random: Random): GameContext {
  let ticket = random();
  for (const [context, share] of Object.entries(mix.share) as Array<[GameContext, number]>) {
    ticket -= share;
    if (ticket <= 0) return context;
  }
  return 'MATH_DUEL';
}

/** How many questions one game gives: a real game's count, scaled to the condition's average. */
export function questionsThisGame(mix: QuestionMix, average: number, random: Random): number {
  if (!mix.counts.length || mix.perPlayer.mean <= 0) return average;
  const real = mix.counts[Math.floor(random() * mix.counts.length)];
  return Math.max(0, Math.round((real * average) / mix.perPlayer.mean));
}

/** A fresh in-game player state carrying the training snapshot, as a study game builds it. */
function seatFromSnapshot(snapshot: SessionResult['snapshot']): PlayerState {
  const [seat] = initializeGameState('game_SIM', [{
    id: 'pupil', playerId: 'pupil', name: 'Sim', color: '#000', order: 0,
    masteryPriors: snapshot.mastery, attemptPriors: snapshot.attempts,
  }]).players;
  return seat;
}

/** The tier the oracle would choose: the one whose true chance is nearest the target. */
export function oracleTier(pupil: SimPupil, skill: SkillName): Tier {
  return ([1, 2, 3] as Tier[]).reduce((best, tier) =>
    Math.abs(trueCorrectChance(pupil, skill, tier) - ORACLE_TARGET) <
      Math.abs(trueCorrectChance(pupil, skill, best) - ORACLE_TARGET) ? tier : best);
}

/** Answer one question as this pupil would: maybe a hint, maybe too late. */
function answer(pupil: SimPupil, skill: SkillName, tier: Tier, canHint: boolean, config: SessionConfig, random: Random) {
  const trueChance = trueCorrectChance(pupil, skill, tier);
  const hinted = canHint && random() < config.hintRate;
  const timedOut = random() < config.timeoutRate;
  // A hint helps: it closes a third of the gap to certain.
  const chance = hinted ? trueChance + (1 - trueChance) / 3 : trueChance;
  const correct = !timedOut && random() < chance;
  if (!timedOut) practise(pupil, skill, random);
  return { trueChance, hinted, timedOut, correct };
}

export function runSession(pupil: SimPupil, config: SessionConfig, mix: QuestionMix, random: Random): SessionResult {
  const attempts: SimAttempt[] = [];
  let order = 0;

  // ---- Training round: easy questions, every skill once per round, no hints. ----
  const mastery: Record<string, number> = Object.fromEntries(SKILL_NAMES.map((s) => [s, INITIAL_MASTERY]));
  const counted: Record<string, number> = Object.fromEntries(SKILL_NAMES.map((s) => [s, 0]));
  const easy = BKT_PARAMS_BY_DIFFICULTY[1];
  for (let round = 0; round < config.warmupPerSkill; round++) {
    const skills = shuffle([...SKILL_NAMES], random);
    for (const skill of skills) {
      const before = mastery[skill];
      const predicted = predictCorrectProbability(before, easy);
      const { trueChance, timedOut, correct } = answer(pupil, skill, 1, false, config, random);
      if (!timedOut) {
        mastery[skill] = updateMastery(before, correct, easy);
        counted[skill]++;
      }
      attempts.push({
        pupilId: pupil.id, phase: 'training', context: 'WARMUP', skill, tier: 1, correct, timedOut, hinted: false,
        independent: !timedOut, predicted, masteryBefore: before, masteryAfter: mastery[skill], trueChance, order: order++,
      });
    }
  }
  const snapshot = { mastery: { ...mastery }, attempts: { ...counted } };

  // ---- Two games, each from the snapshot. ----
  for (const phase of ['game1', 'game2'] as const) {
    let seat = seatFromSnapshot(snapshot);
    let hintsUsed = 0;
    const questions = questionsThisGame(mix, config.questionsPerGame, random);
    for (let q = 0; q < questions; q++) {
      const context = drawContext(mix, random);
      const themed = context === 'SMART_BUY' || context === 'MATH_DUEL';
      const chosen: MathChallenge = selectChallenge({
        masteryStates: seat.masteryStates,
        context,
        consecutiveFailures: seat.consecutiveFailures,
        skillAttempts: seat.skillAttempts,
        propertySkillTheme: themed && random() < 0.6 ? SKILL_NAMES[Math.floor(random() * SKILL_NAMES.length)] : undefined,
        recentQuestionFingerprints: seat.recentQuestionFingerprints,
        recentSkillHistory: seat.recentIssuedSkills,
        previousDifficultyBySkill: seat.lastQuestionDifficulty,
      });
      const skill = chosen.skillName;
      const tier: Tier = config.policy === 'bkt' ? chosen.difficulty
        : config.policy === 'fixed' ? 2 : oracleTier(pupil, skill);
      const challenge = { ...chosen, difficulty: tier } as MathChallenge;
      seat = rememberIssuedQuestion(seat, challenge);

      const before = seat.masteryStates[skill];
      const predicted = predictCorrectProbability(before, getAdjustedParams(tier));
      const result = answer(pupil, skill, tier, hintsUsed < MAX_HINTS_PER_MATCH, config, random);
      if (result.hinted) hintsUsed++;
      const { newMastery } = updatePlayerMastery(seat, skill, result.correct, tier, result.timedOut, result.hinted);
      seat = { ...seat, ...applyAnswerToPlayer(seat, skill, result.correct, newMastery, result.timedOut, result.hinted) };
      attempts.push({
        pupilId: pupil.id, phase, context, skill, tier, correct: result.correct, timedOut: result.timedOut,
        hinted: result.hinted, independent: !result.timedOut && !result.hinted, predicted,
        masteryBefore: before, masteryAfter: seat.masteryStates[skill], trueChance: result.trueChance, order: order++,
      });
    }
  }
  return { attempts, snapshot };
}
