// ============================================
// Placement: where each skill's ladder starts, from the training round
//
// The training round asks a few easy-tier questions per skill (three in the
// study) and uses them to place the skill on a level. Placement is a small
// Bayesian search in the spirit of QUEST (Watson & Pelli, 1983). Each possible
// level is a hypothesis about the highest level the pupil can already do;
// every answer reweights them using the game's own easy-tier guess and slip;
// the next question goes to the level that is expected to leave the least
// uncertainty; the pupil is placed at the most likely level. With error-free
// answers it is a binary search (bisection).
//
// simulation/ladderStudy.ts compares this rule with a one-step staircase
// (Levitt, 1971), which with three answers cannot end on every level.
//
// A timeout counts as a wrong answer for placement (but is no BKT evidence).
// ============================================

import { BKT_PARAMS_BY_DIFFICULTY } from './bkt.defaults';
import { LADDER_LEVELS, TOP_LEVEL, type Level } from './ladder';

export interface PlacementAnswer {
  level: Level;
  isCorrect: boolean;
}

/** Hypotheses: the highest level the pupil can do on the easy tier (0 = none of them). */
const HYPOTHESES = [0, 1, 2, 3, 4, 5] as const;
const { pG: GUESS, pS: SLIP } = BKT_PARAMS_BY_DIFFICULTY[1];

function chanceRight(level: Level, highest: number): number {
  return level <= highest ? 1 - SLIP : GUESS;
}

/** The weight of each hypothesis after these answers, from an even start. */
export function placementBelief(answers: readonly PlacementAnswer[]): number[] {
  const weights = HYPOTHESES.map((h) => answers.reduce((w, a) => {
    const right = chanceRight(a.level, h);
    return w * (a.isCorrect ? right : 1 - right);
  }, 1));
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => w / total);
}

function entropy(belief: readonly number[]): number {
  return -belief.reduce((sum, p) => (p > 0 ? sum + p * Math.log2(p) : sum), 0);
}

/** The level whose answer is expected to leave the least uncertainty (lowest level on a tie). */
function mostInformativeLevel(answers: readonly PlacementAnswer[]): Level {
  const belief = placementBelief(answers);
  let best: Level = LADDER_LEVELS[0];
  let bestEntropy = Infinity;
  for (const level of LADDER_LEVELS) {
    const right = belief.reduce((sum, p, h) => sum + p * chanceRight(level, HYPOTHESES[h]), 0);
    const expected = right * entropy(placementBelief([...answers, { level, isCorrect: true }]))
      + (1 - right) * entropy(placementBelief([...answers, { level, isCorrect: false }]));
    if (expected < bestEntropy - 1e-12) {
      best = level;
      bestEntropy = expected;
    }
  }
  return best;
}

/** The most likely level, at least 1 (lowest on a tie). */
function mostLikelyLevel(answers: readonly PlacementAnswer[]): Level {
  const belief = placementBelief(answers);
  const h = HYPOTHESES[belief.indexOf(Math.max(...belief))];
  return Math.min(TOP_LEVEL, Math.max(1, h)) as Level;
}

/** The level of a skill's first training question. */
export function firstPlacementLevel(): Level {
  return mostInformativeLevel([]);
}

/**
 * Where the skill goes after these answers: the next question's level while
 * questions remain, and the placement once none do.
 */
export function nextPlacementLevel(answers: readonly PlacementAnswer[], remaining: number): Level {
  return remaining > 0 ? mostInformativeLevel(answers) : mostLikelyLevel(answers);
}
