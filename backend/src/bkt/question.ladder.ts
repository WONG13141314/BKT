// ============================================
// Ladder questions: five digit levels, with tiers inside each level
//
// The level sets how many digits the numbers have; the tier inside a level sets
// how much regrouping the written method needs, the two main sources of
// difficulty in multi-digit arithmetic (Artemenko et al., 2018; Imbo et al.,
// 2007). Levels 1 and 2 have two tiers, levels 3 to 5 have three:
//
//              Tier 1            Tier 2              Tier 3
//   + and −    no regrouping     one regrouping      two or more
//   ×          no carry          one carry           two or more       (n-digit × 1-digit)
//   ÷          ÷ 2–5, exact      ÷ 4–9, remainder    ÷ a 2-digit number (n-digit dividend)
//
// Level 1 is the number facts. For + and − tier 2 crosses ten (7 + 5, 12 − 5).
// For × and ÷ the tiers follow the problem-size effect, the robust finding that
// facts with larger numbers are slower and more error-prone (Zbrodoff & Logan,
// 2005): tier 1 uses factors 2–5, tier 2 a factor of 6–9.
//
// Three cells repeat the original three-tier bank exactly, so content already
// validated stays the same: level 3 tier 1, level 4 tier 2 and level 5 tier 3
// of + and −, and the same cells of ÷ (level 3 tier 1, level 4 tier 2).
// ============================================

import {
  addWithoutCarrying,
  buildColumnQuestion,
  buildDivisionQuestion,
  countBorrows,
  countCarries,
  countMultiplyCarries,
  generateAddition,
  generateDivision,
  generateSubtraction,
  MAX_VALUE,
  multiplyWithoutCarrying,
  randInt,
  sample,
  subtractSmallerFromLarger,
  subtractWithoutPayingBack,
  type GeneratedQuestion,
} from './question.generator';
import { tiersAt, type Level } from './ladder';

/** Saved with every ladder attempt in place of the three-tier bank's version. */
export const LADDER_CONTENT_VERSION = 'ladder-v1';

type Tier = 1 | 2 | 3;
type Pair = [number, number];

/** Smallest and largest number with `digits` digits. */
function span(digits: number): [number, number] {
  return digits === 1 ? [1, 9] : [10 ** (digits - 1), 10 ** digits - 1];
}

/** Keep a tier inside the level: levels 1 and 2 have no tier 3. */
export function tierWithin(level: Level, tier: Tier): Tier {
  return Math.min(tier, tiersAt(level)) as Tier;
}

// ---- Addition ----

/** How many carries each tier needs at a level: an exact count, or a minimum. */
function regroupingRule(level: Level, tier: Tier): (count: number) => boolean {
  if (tier === 1) return (count) => count === 0;
  if (tier === 2 && level >= 3) return (count) => count === 1;
  // Level 1 and 2 tier 2 (one carry fits in two digits), and every tier 3.
  return tier === 2 ? (count) => count >= 1 : (count) => count >= 2;
}

const ADDITION_FALLBACK: Record<Level, Partial<Record<Tier, Pair>>> = {
  1: { 1: [3, 4], 2: [7, 5] },
  2: { 1: [32, 45], 2: [47, 38] },
  3: { 2: [358, 127], 3: [258, 367] },
  4: { 1: [3421, 2356], 3: [3678, 2456] },
  5: { 1: [42_315, 31_452], 2: [42_318, 31_456] },
};

function ladderAddition(level: Level, tier: Tier): GeneratedQuestion {
  if (level === 3 && tier === 1) return generateAddition(1);
  if (level === 4 && tier === 2) return generateAddition(2);
  if (level === 5 && tier === 3) return generateAddition(3);

  const accept = regroupingRule(level, tier);
  let pair: Pair;
  if (level === 1) {
    pair = sample<Pair>(() => [randInt(1, 9), randInt(1, 9)],
      ([a, b]) => (tier === 1 ? a + b <= 9 : a + b >= 10), ADDITION_FALLBACK[1][tier]!);
  } else if (level === 5) {
    // A 5-digit number plus a 4- or 5-digit number, within 100 000.
    pair = sample<Pair>(() => {
      const a = randInt(10_000, 89_999);
      return [a, randInt(1000, MAX_VALUE - a)];
    }, ([a, b]) => accept(countCarries(a, b)), ADDITION_FALLBACK[5][tier]!);
  } else {
    // Both numbers and the sum keep the level's digits.
    const [low, high] = span(level);
    pair = sample<Pair>(() => [randInt(low, high), randInt(low, high)],
      ([a, b]) => a + b <= high && accept(countCarries(a, b)), ADDITION_FALLBACK[level][tier]!);
  }

  const [top, bottom] = pair;
  const answer = top + bottom;
  return {
    ...buildColumnQuestion({
      skillName: 'Addition', operation: '+', top, bottom, difficulty: tier,
      regroupings: countCarries(top, bottom),
      misconceptions: level === 1
        ? [addWithoutCarrying(top, bottom), answer + 1, answer - 1, answer + 2]
        : [addWithoutCarrying(top, bottom)],
      mayHideDigit: level >= 2, fact: level === 1,
    }),
    level,
  };
}

// ---- Subtraction ----

const SUBTRACTION_FALLBACK: Record<Level, Partial<Record<Tier, Pair>>> = {
  1: { 1: [9, 4], 2: [12, 5] },
  2: { 1: [87, 42], 2: [72, 38] },
  3: { 2: [752, 318], 3: [523, 267] },
  4: { 1: [8765, 4321], 3: [6234, 2768] },
  5: { 1: [87_654, 43_210], 2: [87_652, 43_218] },
};

function ladderSubtraction(level: Level, tier: Tier): GeneratedQuestion {
  if (level === 3 && tier === 1) return generateSubtraction(1);
  if (level === 4 && tier === 2) return generateSubtraction(2);
  if (level === 5 && tier === 3) return generateSubtraction(3);

  const accept = regroupingRule(level, tier);
  let pair: Pair;
  if (level === 1) {
    // Tier 1: within 9. Tier 2: a teen number minus a single digit across ten (12 − 5).
    pair = tier === 1
      ? sample<Pair>(() => {
        const a = randInt(2, 9);
        return [a, randInt(1, a - 1)];
      }, () => true, SUBTRACTION_FALLBACK[1][1]!)
      : sample<Pair>(() => [randInt(11, 18), randInt(2, 9)],
        ([a, b]) => a % 10 < b && a - b <= 9, SUBTRACTION_FALLBACK[1][2]!);
  } else {
    // The difference keeps the level's digits, as in the original bank.
    const [low, high] = span(level);
    const lowTop = level === 5 ? 20_000 : 2 * low;
    const lowBottom = level === 5 ? 1000 : low;
    pair = sample<Pair>(() => {
      const a = randInt(lowTop, high);
      return [a, randInt(lowBottom, a - lowBottom)];
    }, ([a, b]) => accept(countBorrows(a, b)), SUBTRACTION_FALLBACK[level][tier]!);
  }

  const [top, bottom] = pair;
  const answer = top - bottom;
  return {
    ...buildColumnQuestion({
      skillName: 'Subtraction', operation: '-', top, bottom, difficulty: tier,
      regroupings: countBorrows(top, bottom),
      misconceptions: level === 1
        ? [subtractSmallerFromLarger(top, bottom), answer + 1, answer - 1, answer + 2]
        : [subtractSmallerFromLarger(top, bottom), subtractWithoutPayingBack(top, bottom)],
      mayHideDigit: level >= 2, fact: level === 1,
    }),
    level,
  };
}

// ---- Multiplication: an n-digit number × one digit ----

const MULTIPLICATION_FALLBACK: Record<Level, Partial<Record<Tier, Pair>>> = {
  1: { 1: [4, 3], 2: [7, 8] },
  2: { 1: [23, 3], 2: [47, 6] },
  3: { 1: [213, 3], 2: [214, 4], 3: [347, 6] },
  4: { 1: [2132, 3], 2: [2142, 3], 3: [4786, 7] },
  5: { 1: [21_312, 3], 2: [21_412, 3], 3: [13_687, 6] },
};

function ladderMultiplication(level: Level, tier: Tier): GeneratedQuestion {
  let pair: Pair;
  if (level === 1) {
    // Times-table facts: tier 1 both factors 2–5, tier 2 at least one of 6–9.
    pair = sample<Pair>(() => [randInt(2, 9), randInt(2, 9)],
      ([a, b]) => (tier === 1 ? Math.max(a, b) <= 5 : Math.max(a, b) >= 6), MULTIPLICATION_FALLBACK[1][tier]!);
  } else {
    const accept = regroupingRule(level, tier);
    const [low, high] = span(level);
    pair = sample<Pair>(() => {
      const b = randInt(2, 9);
      return [randInt(low, Math.min(high, Math.floor(MAX_VALUE / b))), b];
    }, ([a, b]) => a % 10 !== 0 && accept(countMultiplyCarries(a, b)), MULTIPLICATION_FALLBACK[level][tier]!);
  }

  const [top, bottom] = pair;
  // A fact's typical errors are its neighbours in the table: one group too few or too many.
  const neighbours = [(top - 1) * bottom, (top + 1) * bottom, top * (bottom - 1), top * (bottom + 1)];
  return {
    ...buildColumnQuestion({
      skillName: 'Multiplication', operation: '×', top, bottom, difficulty: tier,
      regroupings: countMultiplyCarries(top, bottom),
      misconceptions: level === 1 ? neighbours : [multiplyWithoutCarrying(top, bottom)],
      mayHideDigit: false, fact: level === 1,
    }),
    level,
  };
}

// ---- Division: one step of the long-division layout ----

function ladderDivision(level: Level, tier: Tier): GeneratedQuestion {
  if (level === 3 && tier === 1) return { ...generateDivision(1), level };
  if (level === 4 && tier === 2) return { ...generateDivision(2), level };

  if (level === 1) {
    // The inverse of a times-table fact (56 ÷ 7), sized like the multiplication tiers.
    const [divisor, quotient] = sample<Pair>(() => [randInt(2, 9), randInt(2, 9)],
      ([d, q]) => (tier === 1 ? Math.max(d, q) <= 5 : Math.max(d, q) >= 6), tier === 1 ? [4, 3] : [7, 8]);
    return { ...buildDivisionQuestion(divisor, divisor * quotient, tier, true), level };
  }

  const [low, high] = span(level);
  let divisor: number;
  let dividend: number;
  if (tier === 1) {
    divisor = randInt(2, 5);
    dividend = divisor * randInt(Math.ceil(low / divisor), Math.floor(high / divisor));
  } else if (tier === 2) {
    divisor = randInt(4, 9);
    const quotient = randInt(Math.ceil(low / divisor), Math.floor(high / divisor) - 1);
    dividend = divisor * quotient + randInt(1, divisor - 1);
  } else {
    divisor = sample(() => randInt(12, 99), (d) => d % 10 !== 0, 37);
    dividend = randInt(Math.max(low, divisor), Math.min(high, MAX_VALUE));
  }
  return { ...buildDivisionQuestion(divisor, dividend, tier), level };
}

const LADDER_GENERATORS: Record<string, (level: Level, tier: Tier) => GeneratedQuestion> = {
  Addition: ladderAddition,
  Subtraction: ladderSubtraction,
  Multiplication: ladderMultiplication,
  Division: ladderDivision,
};

/** A question for `skillName` at a digit level and a tier inside it (clamped to the level's tiers). */
export function generateLadderQuestion(skillName: string, level: Level, tier: Tier): GeneratedQuestion {
  const generator = LADDER_GENERATORS[skillName];
  if (!generator) {
    throw new Error(`Unknown skill: ${skillName}. Available: ${Object.keys(LADDER_GENERATORS).join(', ')}`);
  }
  const question = generator(level, tierWithin(level, tier));
  return { ...question, level };
}
