// ============================================
// Ladder BKT (ladder-v1)
//
// The original game drew every question from three tiers: 3-, 4- and 5-digit
// numbers. BKT's estimate rises quickly, so a strong player soon reached the top
// tier with nowhere left to go, and a weak one had nothing easier than 3 digits.
// The ladder gives each operation five levels, 1-digit to 5-digit numbers, with
// easy / medium / hard tiers inside each level as before.
//
//   - Each level keeps its own BKT estimate. The current level's estimate lives
//     in the player's `masteryStates` and `skillAttempts`, so the selector and
//     the update rule work unchanged inside a level; the other levels wait in
//     `meters`.
//   - Move up when the estimate passes the mastery line (0.95, the usual BKT
//     criterion: Corbett & Anderson, 1995) on enough answers, including a
//     correct one at the level's top tier.
//   - Move down after repeated errors: two wrong answers already send the player
//     back to the easy tier; two more on the easy questions drop one level.
//   - Carry-over: a new level does not start from the beginner prior. It starts
//     from part of what the level below showed, in the spirit of estimating
//     starting knowledge from prerequisite skills (Botelho, Wan & Heffernan,
//     2015). How much carries over (k) is tested in the simulation and can be
//     fitted from the study data.
//   - Placement: the training round finds each skill's starting level, so a
//     player starts near their own level, whatever their age (bkt/placement.ts).
// ============================================

import { INITIAL_MASTERY } from './bkt.defaults';
import { clampProbability } from './bkt.utils';

export type Level = 1 | 2 | 3 | 4 | 5;
export const LADDER_LEVELS: readonly Level[] = [1, 2, 3, 4, 5];
export const TOP_LEVEL: Level = 5;

/** Saved with every ladder attempt, so its data stays separable from the three-tier version. */
export const LADDER_VERSION = 'ladder-v1';

/**
 * Where a player with no ladder history starts. Level 3 holds the original easy
 * tier's content (3-digit numbers), so a returning player keeps their estimate
 * on the questions it was built from.
 */
export const DEFAULT_START_LEVEL: Level = 3;

export interface LadderRules {
  /** Estimate needed to move up. */
  promoteAt: number;
  /** Answers needed at the level before moving up (the hard tier unlocks at 5). */
  promoteMinAttempts: number;
  /** Wrong answers in a row at the level before moving down. */
  demoteAfterFailures: number;
  /** k: the share of the level below's progress a new level starts with. */
  carryOver: number;
}

export const DEFAULT_LADDER_RULES: LadderRules = {
  promoteAt: 0.95,
  promoteMinAttempts: 5,
  demoteAfterFailures: 4,
  carryOver: 0.5,
};

/** Levels 1 and 2 have two tiers (no regrouping, regrouping); levels 3 to 5 have three. */
export function tiersAt(level: Level): 2 | 3 {
  return level <= 2 ? 2 : 3;
}

export function isLevel(value: unknown): value is Level {
  return typeof value === 'number' && (LADDER_LEVELS as readonly number[]).includes(value);
}

/** One level's estimate, kept while the player works on another level. */
export interface LevelMeter {
  p: number;
  attempts: number;
  /** Whether this level's top tier has been answered correctly. */
  topTierCorrect: boolean;
}

/**
 * A player's ladder for one operation. The current level's estimate and answer
 * count are the player's `masteryStates[skill]` and `skillAttempts[skill]`.
 */
export interface SkillLadder {
  level: Level;
  topTierCorrect: boolean;
  /** Levels other than the current one. */
  meters: Partial<Record<Level, LevelMeter>>;
}

/** skillName → ladder. */
export type LadderState = Record<string, SkillLadder>;

/** The whole ladder for one operation, current level included, as saved with an attempt. */
export interface SkillLadderRecord {
  version: typeof LADDER_VERSION;
  level: Level;
  meters: Partial<Record<Level, LevelMeter>>;
}

export function startLadder(level: Level = DEFAULT_START_LEVEL): SkillLadder {
  return { level, topTierCorrect: false, meters: {} };
}

/** Where a new level starts: the beginner prior plus a share k of the progress below. */
export function carryOver(pBelow: number, k: number = DEFAULT_LADDER_RULES.carryOver): number {
  return clampProbability(INITIAL_MASTERY + k * Math.max(0, pBelow - INITIAL_MASTERY));
}

export interface LadderStep {
  ladder: SkillLadder;
  /** The estimate, answer count and wrong-in-a-row count at the (possibly new) current level. */
  p: number;
  attempts: number;
  failures: number;
  change: 'UP' | 'DOWN' | null;
}

/**
 * Apply one independent answer at the current level. `current` holds the values
 * after the usual BKT update and counters, so this only decides whether the
 * player changes level.
 */
export function stepLadder(
  ladder: SkillLadder,
  current: { p: number; attempts: number; failures: number },
  answer: { isCorrect: boolean; tier: 1 | 2 | 3 },
  rules: LadderRules = DEFAULT_LADDER_RULES
): LadderStep {
  const { level } = ladder;
  const topTierCorrect = ladder.topTierCorrect || (answer.isCorrect && answer.tier >= tiersAt(level));
  const here: LevelMeter = { p: current.p, attempts: current.attempts, topTierCorrect };

  if (level < TOP_LEVEL && answer.isCorrect && current.p >= rules.promoteAt &&
      current.attempts >= rules.promoteMinAttempts && topTierCorrect) {
    const next = (level + 1) as Level;
    const { [next]: saved, ...others } = ladder.meters;
    const start = saved ?? { p: carryOver(current.p, rules.carryOver), attempts: 0, topTierCorrect: false };
    return {
      ladder: { level: next, topTierCorrect: start.topTierCorrect, meters: { ...others, [level]: here } },
      p: start.p, attempts: start.attempts, failures: 0, change: 'UP',
    };
  }

  if (level > 1 && !answer.isCorrect && current.failures >= rules.demoteAfterFailures) {
    const previous = (level - 1) as Level;
    const { [previous]: saved, ...others } = ladder.meters;
    const back = saved ?? { p: INITIAL_MASTERY, attempts: 0, topTierCorrect: false };
    // The top tier must be shown again before the next move up, so a player at
    // a boundary does not bounce between two levels on every answer.
    return {
      ladder: { level: previous, topTierCorrect: false, meters: { ...others, [level]: here } },
      p: back.p, attempts: back.attempts, failures: 0, change: 'DOWN',
    };
  }

  return { ladder: { ...ladder, topTierCorrect }, p: current.p, attempts: current.attempts, failures: current.failures, change: null };
}

/** The saved form: the current level's estimate joins the other levels. */
export function toLadderRecord(ladder: SkillLadder, p: number, attempts: number): SkillLadderRecord {
  return {
    version: LADDER_VERSION,
    level: ladder.level,
    meters: { ...ladder.meters, [ladder.level]: { p, attempts, topTierCorrect: ladder.topTierCorrect } },
  };
}

/** Back from the saved form. Returns null for anything that is not a valid ladder record. */
export function fromLadderRecord(raw: unknown): { ladder: SkillLadder; p: number; attempts: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Partial<SkillLadderRecord>;
  const level = Number(record.level);
  if (!isLevel(level) || !record.meters || typeof record.meters !== 'object') return null;

  const meters: Partial<Record<Level, LevelMeter>> = {};
  for (const [key, value] of Object.entries(record.meters)) {
    const at = Number(key);
    const meter = value as Partial<LevelMeter> | undefined;
    if (!isLevel(at) || !meter || !Number.isFinite(meter.p) || !Number.isFinite(meter.attempts)) continue;
    meters[at] = { p: clampProbability(Number(meter.p)), attempts: Math.max(0, Math.floor(Number(meter.attempts))), topTierCorrect: meter.topTierCorrect === true };
  }
  const { [level]: current, ...others } = meters;
  return {
    ladder: { level, topTierCorrect: current?.topTierCorrect ?? false, meters: others },
    p: current?.p ?? INITIAL_MASTERY,
    attempts: current?.attempts ?? 0,
  };
}

/**
 * The answer counts that unlock harder tiers in the selector (medium after 2,
 * hard after 5), per skill. They count the skill's answers on every level, so
 * moving to a new level does not lock the harder tiers again.
 */
export function gateAttempts(
  player: { ladder?: LadderState; skillAttempts: Record<string, number> }
): Record<string, number> {
  const { ladder } = player;
  if (!ladder) return player.skillAttempts;
  return Object.fromEntries(Object.entries(player.skillAttempts).map(([skill, n]) => [skill, answersAcrossLevels(ladder[skill], n)]));
}

/** Answers on every level of one operation: the current level's plus the saved ones. */
export function answersAcrossLevels(ladder: SkillLadder | undefined, currentAttempts: number): number {
  if (!ladder) return currentAttempts;
  return currentAttempts + Object.values(ladder.meters).reduce((sum, meter) => sum + (meter?.attempts ?? 0), 0);
}

/** Plain name of a level, for screens and reports. */
export function levelLabel(level: Level): string {
  return `${level}-digit`;
}

/** Each skill's current level, for the selector; undefined for a player on the three tiers. */
export function ladderLevels(player: { ladder?: LadderState }): Record<string, Level> | undefined {
  if (!player.ladder) return undefined;
  return Object.fromEntries(Object.entries(player.ladder).map(([skill, ladder]) => [skill, ladder.level]));
}

/** A player's saved ladder for one skill, or undefined for a player on the three tiers. */
export function ladderRecordOf(
  player: { ladder?: LadderState; masteryStates: Record<string, number>; skillAttempts: Record<string, number> } | undefined,
  skill: string
): SkillLadderRecord | undefined {
  const ladder = player?.ladder?.[skill];
  if (!player || !ladder) return undefined;
  return toLadderRecord(ladder, player.masteryStates[skill] ?? INITIAL_MASTERY, player.skillAttempts[skill] ?? 0);
}

/**
 * Move a skill to another level during placement (training round) and carry
 * the estimate as `stepLadder` does: a level seen before resumes; a new level
 * above starts from the carry-over, once per level climbed; a new level below
 * starts from the beginner prior. Shared by the real training round and the
 * simulation, so both place pupils by the same rule.
 */
export function applyPlacementMove(
  ladder: SkillLadder,
  current: { p: number; attempts: number },
  move: Level,
  k: number = DEFAULT_LADDER_RULES.carryOver
): { ladder: SkillLadder; p: number; attempts: number } {
  if (move === ladder.level) return { ladder, p: current.p, attempts: current.attempts };
  const { [move]: saved, ...others } = ladder.meters;
  const here: LevelMeter = { p: current.p, attempts: current.attempts, topTierCorrect: ladder.topTierCorrect };
  let climbed = current.p;
  for (let level = ladder.level; level < move; level++) climbed = carryOver(climbed, k);
  const target = saved ?? (move > ladder.level
    ? { p: climbed, attempts: 0, topTierCorrect: false }
    : { p: INITIAL_MASTERY, attempts: 0, topTierCorrect: false });
  return {
    ladder: { level: move, topTierCorrect: target.topTierCorrect, meters: { ...others, [ladder.level]: here } },
    p: target.p,
    attempts: target.attempts,
  };
}


