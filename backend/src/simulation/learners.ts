// ============================================
// Simulated pupils for the pre-study simulation (plan #19)
//
// Each pupil has a hidden true skill that the game never sees. Two kinds of
// learner are used, because conclusions can depend on how learning is
// assumed to work (Doroudi et al., 2017):
//
//   - 'bkt': BKT's own assumption. A skill is known or not known; a pupil who
//     does not know it may learn it at each practice; the answer depends only
//     on that hidden state and the tier's guess and slip.
//   - 'gradual': ability rises a little with each practice, and the chance of
//     a right answer follows a logistic curve in ability minus tier
//     difficulty (an item-response model), with a guessing floor.
//
// The true guess and slip values deliberately differ a little from the values
// the game assumes, as real pupils will.
// ============================================

import { SKILL_NAMES, type SkillName } from '../features/game/game.constants';

export type LearnerKind = 'bkt' | 'gradual';
export type Tier = 1 | 2 | 3;
export type Random = () => number;

/** A small, fast, seedable random number generator (Mulberry32). */
export function seededRandom(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A fair random order (Fisher–Yates); sorting by a random comparator is biased. */
export function shuffle<T>(items: T[], random: Random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A standard normal draw (Box–Muller). */
export function normal(random: Random): number {
  const u = Math.max(random(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

const logistic = (x: number) => 1 / (1 + Math.exp(-x));

/** How much harder each skill is than the average, for Year 4–6 pupils. */
export const SKILL_SHIFT: Record<SkillName, number> = {
  Addition: -0.5, Subtraction: -0.1, Multiplication: 0.2, Division: 0.6,
};

/** True guess and slip for BKT-style learners (the game assumes .30/.05, .25/.10, .20/.10). */
export const TRUE_GUESS_SLIP: Record<Tier, { guess: number; slip: number }> = {
  1: { guess: 0.28, slip: 0.06 },
  2: { guess: 0.22, slip: 0.10 },
  3: { guess: 0.15, slip: 0.14 },
};
/** True chance that a BKT-style learner who does not know a skill learns it at one practice. */
export const TRUE_LEARN = 0.12;

/** Tier difficulty on the ability scale, for gradual learners. */
export const TIER_DIFFICULTY: Record<Tier, number> = { 1: -1.0, 2: 0.3, 3: 1.4 };
const GRADUAL_GUESS = 0.22;
const GRADUAL_SLIP = 0.04;
/** Ability gained with each practice, for gradual learners. */
export const GRADUAL_GAIN = 0.05;

export interface SimPupil {
  id: string;
  kind: LearnerKind;
  yearGroup: 4 | 5 | 6;
  /** Overall ability: older pupils a little higher. */
  ability: number;
  /** BKT-style: whether each skill is known now. */
  known: Record<SkillName, boolean>;
  /** Gradual: ability on each skill now. */
  theta: Record<SkillName, number>;
  /** Share of starting knowledge, kept for parameter-recovery checks. */
  startKnownChance: Record<SkillName, number>;
}

export function makePupil(id: string, kind: LearnerKind, random: Random): SimPupil {
  const yearGroup = (4 + Math.floor(random() * 3)) as 4 | 5 | 6;
  const ability = normal(random) + (yearGroup - 5) * 0.3;
  const known = {} as Record<SkillName, boolean>;
  const theta = {} as Record<SkillName, number>;
  const startKnownChance = {} as Record<SkillName, number>;
  for (const skill of SKILL_NAMES) {
    const level = ability + normal(random) * 0.5 - SKILL_SHIFT[skill];
    startKnownChance[skill] = logistic(1.3 * level + 0.2);
    known[skill] = random() < startKnownChance[skill];
    theta[skill] = level;
  }
  return { id, kind, yearGroup, ability, known, theta, startKnownChance };
}

/** The true chance that this pupil answers this skill and tier right, now. */
export function trueCorrectChance(pupil: SimPupil, skill: SkillName, tier: Tier): number {
  if (pupil.kind === 'bkt') {
    const { guess, slip } = TRUE_GUESS_SLIP[tier];
    return pupil.known[skill] ? 1 - slip : guess;
  }
  const fit = logistic(1.7 * (pupil.theta[skill] - TIER_DIFFICULTY[tier]));
  return GRADUAL_GUESS + (1 - GRADUAL_GUESS - GRADUAL_SLIP) * fit;
}

/** One practice of a skill: the pupil may learn from it. */
export function practise(pupil: SimPupil, skill: SkillName, random: Random): void {
  if (pupil.kind === 'bkt') {
    if (!pupil.known[skill] && random() < TRUE_LEARN) pupil.known[skill] = true;
  } else {
    pupil.theta[skill] += GRADUAL_GAIN;
  }
}
