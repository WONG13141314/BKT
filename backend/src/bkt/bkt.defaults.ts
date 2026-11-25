import { BktParams } from './bkt.types';

/**
 * One learning rate for every tier. Difficulty changes how likely a guess or a
 * slip is, not how fast a pupil learns (KT-IDEM, Pardos & Heffernan 2011), so
 * the tiers differ in guess and slip only.
 */
export const LEARN_RATE = 0.10;

/** Saved with every attempt, so answers scored under other values stay separable. */
export const BKT_PARAMS_VERSION = 'kt-idem-v1';

// Hand-set parameters for four-option questions. These are literature-bounded
// assumptions, not estimates calibrated against the 10–12-year-old cohort.
export const DEFAULT_BKT_PARAMS: BktParams = {
  pT: LEARN_RATE,
  pG: 0.25,  // 25% chance to guess correctly (four answer choices)
  pS: 0.1,   // 10% chance to slip (careless mistake)
};

// Frozen study values. Keep them until collected gameplay data supports a
// parameter fit assessed on separate evaluation data (RQ3).
export const BKT_PARAMS_BY_DIFFICULTY: Record<1 | 2 | 3, BktParams> = {
  1: { pT: LEARN_RATE, pG: 0.30, pS: 0.05 },  // Easy: easier to guess, harder to slip
  2: { pT: LEARN_RATE, pG: 0.25, pS: 0.10 },  // Medium
  3: { pT: LEARN_RATE, pG: 0.20, pS: 0.10 },  // Hard: harder to guess
};

// Prototype reporting threshold; this is a model estimate, not independently
// validated evidence of mastery. It is separate from difficulty selection.
export const MASTERY_THRESHOLD = 0.85;

// Provisional cold-start prior shared by all skills. The target age alone does
// not establish prior knowledge; future calibration should estimate this value.
export const INITIAL_MASTERY = 0.10;

/**
 * Days without practising a skill before half the progress above the starting
 * prior is assumed lost.
 *
 * Hand-set, like the other parameters. This forgetting extension has not been
 * empirically validated for the proposed cohort and is a prototype limitation.
 */
export const FORGETTING_HALF_LIFE_DAYS = 21;
