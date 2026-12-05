// ============================================
// Question Generator
//
// One shared bank for every player, inside the KSSR Year 4 standard: whole
// numbers and basic operations within 100 000 (DSKP Mathematics Year 4, content
// standard 1.6). Every pupil in the study (Years 4–6) has been taught it.
//
// A tier is set by how much written work the calculation needs, not by the
// size of the answer alone:
//
//                  Easy                 Medium                    Hard
//   Addition       3-digit, no carry    4-digit, one carry        5-digit, 2+ carries
//   Subtraction    3-digit, no borrow   4-digit, one borrow       5-digit, 2+ borrows,
//                                                                 some across zeros
//   Multiplication 2–3-digit × 1-digit  3–4-digit × 1-digit,      4–5-digit × 1-digit,
//                  (at most one carry)  with carrying             3+ carries
//   Division       3-digit ÷ 1-digit,   4-digit ÷ 1-digit,        4–5-digit ÷ 2-digit
//                  exact                with a remainder
//
// Addition, subtraction and multiplication ask for the whole answer (and, for
// addition and subtraction, sometimes one missing digit). Division is worked
// one step at a time on the long-division layout.
// ============================================

import {
  ColumnPlace,
  ColumnQuestion,
  DivisionTarget,
  LongDivisionQuestion,
  LongDivisionStep,
} from '../features/game/game.types';

// ---- Public Interface ----

export interface GeneratedQuestion {
  questionData: ColumnQuestion | LongDivisionQuestion;
  text: string;                 // Server-side log text — never sent to clients
  options: string[];            // Four choices for the missing calculation value
  correctIndex: number;
  difficulty: 1 | 2 | 3;
  skillName: string;
  /** Ladder questions only: the digit level the question came from (see question.ladder.ts). */
  level?: number;
}

/** Saved with every attempt, so answers to an earlier bank stay separable. */
export const QUESTION_CONTENT_VERSION = 'kssr-y4-v1';

/** The largest value any question may reach (Year 4 works within 100 000). */
export const MAX_VALUE = 99_999;

// ---- Random Utilities ----

export function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Draw until `accept` passes. The fallback is a hand-checked example of the
 * tier; it is there so a run of bad luck can never issue an off-tier question.
 */
export function sample<T>(make: () => T, accept: (value: T) => boolean, fallback: T): T {
  for (let attempt = 0; attempt < 500; attempt++) {
    const value = make();
    if (accept(value)) return value;
  }
  return fallback;
}

// ============================================
// The written method, column by column
//
// These count the regroupings a pupil meets when working the standard
// algorithm. They decide which tier a pair of numbers belongs to.
// ============================================

/** Digits of a whole number, ones first. */
function digitsOf(value: number): number[] {
  return String(value).split('').reverse().map(Number);
}

/** Columns that carry when adding `a` and `b`. */
export function countCarries(a: number, b: number): number {
  let carry = 0;
  let count = 0;
  while (a > 0 || b > 0) {
    carry = (a % 10) + (b % 10) + carry >= 10 ? 1 : 0;
    count += carry;
    a = Math.floor(a / 10);
    b = Math.floor(b / 10);
  }
  return count;
}

/** Columns that borrow when taking `b` from `a` (`a` must not be smaller). */
export function countBorrows(a: number, b: number): number {
  let borrow = 0;
  let count = 0;
  while (a > 0 || b > 0) {
    borrow = (a % 10) - borrow < (b % 10) ? 1 : 0;
    count += borrow;
    a = Math.floor(a / 10);
    b = Math.floor(b / 10);
  }
  return count;
}

/** True when a borrow has to pass through a 0 in the top number (4 003 − 1 567). */
export function borrowsAcrossZero(a: number, b: number): boolean {
  let borrow = 0;
  while (a > 0 || b > 0) {
    const top = a % 10;
    if (top === 0 && borrow === 1) return true;
    borrow = top - borrow < (b % 10) ? 1 : 0;
    a = Math.floor(a / 10);
    b = Math.floor(b / 10);
  }
  return false;
}

/**
 * Columns that carry when multiplying `a` by one digit. The leading column is
 * not counted: what is left over there is simply written down.
 */
export function countMultiplyCarries(a: number, digit: number): number {
  const digits = digitsOf(a);
  let carry = 0;
  let count = 0;
  for (let i = 0; i < digits.length - 1; i++) {
    carry = Math.floor((digits[i] * digit + carry) / 10);
    if (carry > 0) count++;
  }
  return count;
}

// ============================================
// Misconception-based distractors
//
// A wrong option should be the answer a child actually reaches by making one
// specific, well-documented error (Brown & Burton, 1978; Brown & VanLehn,
// 1980): forgetting to carry, taking the smaller digit from the larger,
// borrowing without paying back. A wrong answer then says which mistake was
// made, not only that one was made.
// ============================================

/** Column-wise sum with every carry dropped. The classic "forgot to carry". */
export function addWithoutCarrying(a: number, b: number): number {
  let result = 0;
  let place = 1;

  while (a > 0 || b > 0) {
    result += ((a % 10) + (b % 10)) % 10 * place;
    a = Math.floor(a / 10);
    b = Math.floor(b / 10);
    place *= 10;
  }

  return result;
}

/**
 * Column-wise |top − bottom|, i.e. always taking the smaller digit from the
 * larger instead of borrowing. 52 − 37 becomes 25 rather than 15.
 */
export function subtractSmallerFromLarger(a: number, b: number): number {
  let result = 0;
  let place = 1;

  while (a > 0 || b > 0) {
    result += Math.abs((a % 10) - (b % 10)) * place;
    a = Math.floor(a / 10);
    b = Math.floor(b / 10);
    place *= 10;
  }

  return result;
}

/**
 * Borrowing a ten but never taking it off the next column. 52 − 38 becomes 24
 * rather than 14.
 */
export function subtractWithoutPayingBack(a: number, b: number): number {
  let result = 0;
  let place = 1;

  while (a > 0 || b > 0) {
    result += (((a % 10) - (b % 10) + 10) % 10) * place;
    a = Math.floor(a / 10);
    b = Math.floor(b / 10);
    place *= 10;
  }

  return result;
}

/**
 * Multiplying by one digit and dropping every carry: only the ones digit of
 * each column's product is written. 234 × 6 becomes 1 284 rather than 1 404.
 */
export function multiplyWithoutCarrying(a: number, digit: number): number {
  const digits = digitsOf(a);
  const written = digits.map((d, i) =>
    i === digits.length - 1 ? String(d * digit) : String((d * digit) % 10)
  );
  return Number(written.reverse().join(''));
}

/**
 * Four options for a whole answer.
 *
 * Every wrong option ends in the same digit as the right one. With mixed last
 * digits a pupil could work out the ones column only and pick the match, so
 * the question would measure one number fact instead of the whole method.
 * They are also as long as the right one, so a rough estimate cannot rule one
 * out. Misconceptions come first; any gap is filled with the answer wrong by
 * one in a single column, which is what a slipped carry or borrow produces.
 */
function makeAnswerOptions(
  correct: number,
  misconceptions: number[]
): { options: string[]; correctIndex: number } {
  const distractors = new Set<number>();
  const offer = (candidate: number) => {
    if (
      distractors.size < 3 &&
      Number.isInteger(candidate) &&
      candidate > 0 &&
      candidate !== correct &&
      candidate % 10 === correct % 10 &&
      String(candidate).length === String(correct).length
    ) {
      distractors.add(candidate);
    }
  };

  misconceptions.forEach(offer);

  const oneColumnOut: number[] = [];
  for (let unit = 10; unit <= Math.max(10, correct); unit *= 10) {
    oneColumnOut.push(correct + unit, correct - unit);
  }
  shuffle(oneColumnOut).forEach(offer);

  // Very small answers have too few columns to be wrong in; widen the tens.
  for (let step = 2; distractors.size < 3; step++) {
    offer(correct + step * 10);
    offer(correct - step * 10);
  }

  const allValues = shuffle([correct, ...distractors]);
  return {
    options: allValues.map(String),
    correctIndex: allValues.indexOf(correct),
  };
}

/**
 * Four options for one value inside the long-division layout. Plausible errors
 * first, topped up with near misses if they collide or fall below zero.
 */
export function makeOptionsFrom(
  correct: number,
  misconceptions: number[],
  spread: number
): { options: string[]; correctIndex: number } {
  const distractors = new Set<number>();

  for (const candidate of misconceptions) {
    if (distractors.size >= 3) break;
    if (Number.isInteger(candidate) && candidate !== correct && candidate >= 0) {
      distractors.add(candidate);
    }
  }

  let guard = 0;
  while (distractors.size < 3 && guard++ < 100) {
    const offset = randInt(1, spread) * (Math.random() > 0.5 ? 1 : -1);
    const distractor = correct + offset;
    if (distractor !== correct && distractor >= 0) distractors.add(distractor);
  }

  // Degenerate case (e.g. correct === 0 with a tiny spread): pad upward.
  let filler = correct + 1;
  while (distractors.size < 3) {
    if (filler !== correct && filler >= 0) distractors.add(filler);
    filler++;
  }

  const allValues = shuffle([correct, ...distractors]);
  return {
    options: allValues.map(String),
    correctIndex: allValues.indexOf(correct),
  };
}

/**
 * Four 1-digit options for a fill-in-the-digit question.
 *
 * The neighbours come first: being one out is exactly what a dropped carry or a
 * botched borrow produces in a single column.
 */
function makeDigitOptions(correctDigit: number): { options: string[]; correctIndex: number } {
  const distractors = new Set<number>();

  for (const candidate of [correctDigit + 1, correctDigit - 1]) {
    if (candidate >= 0 && candidate <= 9) distractors.add(candidate);
  }

  // The rest come from the unused digits in a shuffled order. Drawing a random
  // digit until a new one turns up would never end if the draws repeated.
  const unused = shuffle(
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => d !== correctDigit && !distractors.has(d))
  );
  while (distractors.size < 3) distractors.add(unused.pop()!);

  const allValues = shuffle([correctDigit, ...distractors]);
  return {
    options: allValues.map(String),
    correctIndex: allValues.indexOf(correctDigit),
  };
}

// ============================================
// Column questions (+, −, ×)
// ============================================

/** Place names, ones first, matching `digitsOf`. */
const PLACES: ColumnPlace[] = [
  'ones', 'tens', 'hundreds', 'thousands', 'ten_thousands', 'hundred_thousands',
];

/**
 * How often addition and subtraction hide one digit instead of the answer.
 * The whole answer stays the main format; a missing digit adds variety and
 * makes the pupil reason about the carry or borrow in one column.
 */
const MISSING_DIGIT_SHARE = 0.25;

export interface ColumnSpec {
  skillName: string;
  operation: '+' | '-' | '×';
  top: number;
  bottom: number;
  difficulty: 1 | 2 | 3;
  regroupings: number;
  /** Wrong answers from known errors, most typical first. */
  misconceptions: number[];
  /** Whether this question may hide one digit instead of the answer. */
  mayHideDigit: boolean;
  /**
   * A one-step number fact (7 + 5, 12 − 5, 7 × 8). Its options come from the
   * errors listed first and near misses, since a fact has no columns for the
   * same-last-digit rule to protect and a 1-digit answer has no same-length
   * alternative that keeps its last digit.
   */
  fact?: boolean;
}

export function buildColumnQuestion(spec: ColumnSpec): GeneratedQuestion {
  const { skillName, operation, top, bottom, difficulty, regroupings } = spec;
  const answer =
    operation === '+' ? top + bottom
    : operation === '-' ? top - bottom
    : top * bottom;

  const base = {
    type: 'column' as const,
    operation,
    topNumber: top,
    bottomNumber: bottom,
    answer,
    regroupings,
    hasRegrouping: regroupings > 0,
  };

  if (spec.mayHideDigit && Math.random() < MISSING_DIGIT_SHARE) {
    const row: 'top' | 'bottom' = Math.random() < 0.5 ? 'top' : 'bottom';
    const digits = digitsOf(row === 'top' ? top : bottom);
    // Above the easy tier the ones column is skipped: it never receives a
    // carry or a borrow, so it would not test regrouping.
    const lowest = difficulty === 1 || digits.length === 1 ? 0 : 1;
    const column = randInt(lowest, digits.length - 1);
    const shown = (value: number, hide: boolean) => {
      const text = String(value).split('');
      if (hide) text[text.length - 1 - column] = '?';
      return text.join('');
    };

    return {
      questionData: {
        ...base,
        missingPosition: 'internal_digit',
        missingDigitPlace: PLACES[column],
        missingDigitRow: row,
      },
      text: `${shown(top, row === 'top')} ${operation} ${shown(bottom, row === 'bottom')} = ${answer}`,
      ...makeDigitOptions(digits[column]),
      difficulty,
      skillName,
    };
  }

  return {
    questionData: { ...base, missingPosition: 'answer' },
    text: `${top} ${operation} ${bottom} = (?)`,
    ...(spec.fact
      ? makeOptionsFrom(answer, spec.misconceptions, 3)
      : makeAnswerOptions(answer, spec.misconceptions)),
    difficulty,
    skillName,
  };
}

type Pair = [number, number];

// ---- 1. Addition ----

export function generateAddition(difficulty: 1 | 2 | 3): GeneratedQuestion {
  let pair: Pair;

  switch (difficulty) {
    case 1:
      // Two 3-digit numbers, no carrying, 3-digit sum.
      pair = sample<Pair>(
        () => [randInt(100, 899), randInt(100, 899)],
        ([a, b]) => countCarries(a, b) === 0 && a + b <= 999,
        [342, 156]
      );
      break;
    case 2:
      // Two 4-digit numbers, exactly one carry, 4-digit sum.
      pair = sample<Pair>(
        () => [randInt(1000, 8999), randInt(1000, 8999)],
        ([a, b]) => countCarries(a, b) === 1 && a + b <= 9999,
        [3476, 2318]
      );
      break;
    default:
      // A 5-digit number plus a 4- or 5-digit number, at least two carries.
      pair = sample<Pair>(
        () => {
          const a = randInt(10_000, 89_999);
          return [a, randInt(1000, MAX_VALUE - a)];
        },
        ([a, b]) => countCarries(a, b) >= 2,
        [47_586, 25_847]
      );
  }

  const [top, bottom] = pair;
  return buildColumnQuestion({
    skillName: 'Addition',
    operation: '+',
    top,
    bottom,
    difficulty,
    regroupings: countCarries(top, bottom),
    misconceptions: [addWithoutCarrying(top, bottom)],
    mayHideDigit: true,
  });
}

// ---- 2. Subtraction ----

/** A 5-digit number with zeros in the hundreds and tens, such as 40 003 or 47 005. */
function numberWithZeros(): number {
  const thousands = Math.random() < 0.5 ? 0 : randInt(1, 9);
  return randInt(2, 9) * 10_000 + thousands * 1000 + randInt(0, 9);
}

export function generateSubtraction(difficulty: 1 | 2 | 3): GeneratedQuestion {
  let pair: Pair;

  switch (difficulty) {
    case 1:
      // Two 3-digit numbers, no borrowing, 3-digit difference.
      pair = sample<Pair>(
        () => {
          const a = randInt(200, 999);
          return [a, randInt(100, a - 100)];
        },
        ([a, b]) => countBorrows(a, b) === 0,
        [786, 342]
      );
      break;
    case 2:
      // Two 4-digit numbers, exactly one borrow.
      pair = sample<Pair>(
        () => {
          const a = randInt(2000, 9999);
          return [a, randInt(1000, a - 1000)];
        },
        ([a, b]) => countBorrows(a, b) === 1,
        [5273, 2148]
      );
      break;
    default:
      // A 5-digit number minus a 4- or 5-digit number, at least two borrows.
      // About a third borrow across zeros, the hardest case of the method.
      if (Math.random() < 0.35) {
        pair = sample<Pair>(
          () => {
            const a = numberWithZeros();
            return [a, randInt(1000, a - 1000)];
          },
          ([a, b]) => borrowsAcrossZero(a, b) && countBorrows(a, b) >= 2,
          [40_003, 12_567]
        );
      } else {
        pair = sample<Pair>(
          () => {
            const a = randInt(20_000, MAX_VALUE);
            return [a, randInt(1000, a - 1000)];
          },
          ([a, b]) => countBorrows(a, b) >= 2,
          [52_314, 17_658]
        );
      }
  }

  const [top, bottom] = pair;
  return buildColumnQuestion({
    skillName: 'Subtraction',
    operation: '-',
    top,
    bottom,
    difficulty,
    regroupings: countBorrows(top, bottom),
    misconceptions: [
      subtractSmallerFromLarger(top, bottom),
      subtractWithoutPayingBack(top, bottom),
    ],
    mayHideDigit: true,
  });
}

// ---- 3. Multiplication ----
//
// Always by one digit, and always the whole product. Multiplying by a 2-digit
// number is also Year 4 content, but its full written working takes far longer
// than a question's time limit allows.

export function generateMultiplication(difficulty: 1 | 2 | 3): GeneratedQuestion {
  let pair: Pair;

  switch (difficulty) {
    case 1:
      // 2- or 3-digit × 2–5, at most one carry.
      pair = sample<Pair>(
        () => [randInt(11, 499), randInt(2, 5)],
        ([a, b]) => a % 10 !== 0 && countMultiplyCarries(a, b) <= 1,
        [123, 3]
      );
      break;
    case 2:
      // 3-digit × 3–9 with two carries, or 4-digit × 2–5 with one or two.
      pair = Math.random() < 0.6
        ? sample<Pair>(
          () => [randInt(200, 999), randInt(3, 9)],
          ([a, b]) => countMultiplyCarries(a, b) === 2,
          [347, 6]
        )
        : sample<Pair>(
          () => [randInt(1000, 9999), randInt(2, 5)],
          ([a, b]) => [1, 2].includes(countMultiplyCarries(a, b)),
          [2416, 3]
        );
      break;
    default:
      // 4-digit × 6–9 or 5-digit × 4–9, at least three carries, within 100 000.
      pair = Math.random() < 0.5
        ? sample<Pair>(
          () => [randInt(2000, 9999), randInt(6, 9)],
          ([a, b]) => countMultiplyCarries(a, b) >= 3,
          [4786, 7]
        )
        : sample<Pair>(
          () => {
            const b = randInt(4, 9);
            return [randInt(10_000, Math.floor(MAX_VALUE / b)), b];
          },
          ([a, b]) => countMultiplyCarries(a, b) >= 3,
          [13_687, 6]
        );
  }

  const [top, bottom] = pair;
  return buildColumnQuestion({
    skillName: 'Multiplication',
    operation: '×',
    top,
    bottom,
    difficulty,
    regroupings: countMultiplyCarries(top, bottom),
    misconceptions: [multiplyWithoutCarrying(top, bottom)],
    mayHideDigit: false,
  });
}

// ============================================
// 4. Division — one step of the long-division layout
//
// A whole long division takes a pupil several minutes, so each question asks
// for one step and shows the work before it. What makes a tier harder is the
// divisor: small times tables, then the larger ones with a remainder, then a
// 2-digit divisor, where each step needs an estimate and a 2-digit product.
// ============================================

/** Walk the long-division algorithm one dividend column at a time. */
function buildDivisionSteps(dividend: number, divisor: number): LongDivisionStep[] {
  const steps: LongDivisionStep[] = [];
  const digits = String(dividend);
  let currentVal = 0;

  for (let i = 0; i < digits.length; i++) {
    currentVal = currentVal * 10 + parseInt(digits[i], 10);
    const quotientDigit = Math.floor(currentVal / divisor);
    const product = quotientDigit * divisor;
    const subtractionResult = currentVal - product;
    steps.push({
      quotientDigit,
      product,
      subtractionResult,
      broughtDownDigit: i + 1 < digits.length ? parseInt(digits[i + 1], 10) : null,
    });
    currentVal = subtractionResult;
  }

  return steps;
}

/**
 * Steps the player can be asked to complete: not a leading column the divisor
 * doesn't go into, since those are skipped when writing the algorithm by hand.
 */
function solvableStepIndices(steps: LongDivisionStep[]): number[] {
  const first = steps.findIndex((s) => s.quotientDigit > 0);
  if (first < 0) return [steps.length - 1];
  return steps.map((_, i) => i).filter((i) => i >= first);
}

export function generateDivision(difficulty: 1 | 2 | 3): GeneratedQuestion {
  let divisor: number;
  let dividend: number;

  switch (difficulty) {
    case 1: {
      // 3-digit ÷ 2–5, divides exactly.
      divisor = randInt(2, 5);
      dividend = divisor * randInt(Math.ceil(100 / divisor), Math.floor(999 / divisor));
      break;
    }
    case 2: {
      // 4-digit ÷ 4–9, leaves a remainder.
      divisor = randInt(4, 9);
      const quotient = randInt(Math.ceil(1000 / divisor), Math.floor(9999 / divisor) - 1);
      dividend = divisor * quotient + randInt(1, divisor - 1);
      break;
    }
    default: {
      // 4- or 5-digit ÷ a 2-digit number that is not a multiple of ten.
      divisor = sample(() => randInt(12, 99), (d) => d % 10 !== 0, 37);
      dividend = randInt(1000, MAX_VALUE);
    }
  }

  return buildDivisionQuestion(divisor, dividend, difficulty);
}

/**
 * One step of the long-division layout for `dividend ÷ divisor`. `difficulty`
 * is the tier: above the easy tier a subtraction or the remainder may be asked
 * too. `factsOnly` keeps a times-table fact to its quotient digit and product.
 */
export function buildDivisionQuestion(
  divisor: number,
  dividend: number,
  difficulty: 1 | 2 | 3,
  factsOnly: boolean = false
): GeneratedQuestion {
  const quotient = Math.floor(dividend / divisor);
  const remainder = dividend % divisor;
  const steps = buildDivisionSteps(dividend, divisor);
  const worked = solvableStepIndices(steps);
  const lastStep = steps.length - 1;

  // What may be asked, and at which steps. A product is asked only where the
  // quotient digit is 2 or more, and a subtraction only where something is
  // taken away: otherwise the answer is already printed on the screen.
  const stepsFor: Partial<Record<DivisionTarget, number[]>> = {
    quotient_digit: worked,
    product: worked.filter((i) => steps[i].quotientDigit >= 2),
  };
  if (difficulty > 1 && !factsOnly) {
    stepsFor.subtraction_result = worked.filter((i) => steps[i].quotientDigit >= 1);
    if (remainder > 0 && steps[lastStep].quotientDigit >= 1) stepsFor.remainder = [lastStep];
  }

  const targets = (Object.keys(stepsFor) as DivisionTarget[]).filter(
    (target) => (stepsFor[target] ?? []).length > 0
  );
  const missingTarget = targets[randInt(0, targets.length - 1)];
  const candidateSteps = stepsFor[missingTarget]!;
  const missingStepIndex = candidateSteps[randInt(0, candidateSteps.length - 1)];
  const step = steps[missingStepIndex];

  let choices: { options: string[]; correctIndex: number };
  switch (missingTarget) {
    case 'quotient_digit':
      choices = makeDigitOptions(step.quotientDigit);
      break;
    case 'product':
      // One group too few or too many, then a dropped carry.
      choices = makeOptionsFrom(step.product, [
        step.product - divisor,
        step.product + divisor,
        multiplyWithoutCarrying(divisor, step.quotientDigit),
        step.product + 10,
      ], 3);
      break;
    case 'subtraction_result':
      choices = makeOptionsFrom(step.subtractionResult, [
        subtractSmallerFromLarger(step.product + step.subtractionResult, step.product),
        step.subtractionResult + 10,
        step.subtractionResult + 1,
        step.subtractionResult - 1,
      ], 3);
      break;
    default:
      // Mistaking the last quotient digit for the remainder, or being one out.
      choices = makeOptionsFrom(remainder, [
        step.quotientDigit,
        remainder + 1,
        remainder - 1,
        divisor - remainder,
      ], 3);
  }

  const questionData: LongDivisionQuestion = {
    type: 'long_division',
    divisor,
    dividend,
    quotient,
    remainder,
    steps,
    missingTarget,
    missingStepIndex,
  };

  return {
    questionData,
    text: `${dividend} ÷ ${divisor} — supply the ${missingTarget.replace(/_/g, ' ')}`,
    ...choices,
    difficulty,
    skillName: 'Division',
  };
}

// ============================================
// Master Generator Registry
// ============================================

const GENERATORS: Record<string, (difficulty: 1 | 2 | 3) => GeneratedQuestion> = {
  Addition: generateAddition,
  Subtraction: generateSubtraction,
  Multiplication: generateMultiplication,
  Division: generateDivision,
};

export function generateQuestion(
  skillName: string,
  difficulty: 1 | 2 | 3
): GeneratedQuestion {
  const generator = GENERATORS[skillName];
  if (!generator) {
    throw new Error(`Unknown skill: ${skillName}. Available: ${Object.keys(GENERATORS).join(', ')}`);
  }
  return generator(difficulty);
}

export function generateQuestionBank(
  questionsPerSkillPerDifficulty: number = 10
): GeneratedQuestion[] {
  const questions: GeneratedQuestion[] = [];
  const skills = Object.keys(GENERATORS);
  const difficulties: (1 | 2 | 3)[] = [1, 2, 3];

  for (const skill of skills) {
    for (const diff of difficulties) {
      for (let i = 0; i < questionsPerSkillPerDifficulty; i++) {
        questions.push(generateQuestion(skill, diff));
      }
    }
  }

  return questions;
}
