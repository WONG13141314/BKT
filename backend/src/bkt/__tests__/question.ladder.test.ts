import { generateLadderQuestion, tierWithin } from '../question.ladder';
import { countBorrows, countCarries, countMultiplyCarries, MAX_VALUE } from '../question.generator';
import { LADDER_LEVELS, tiersAt, type Level } from '../ladder';
import type { ColumnQuestion, LongDivisionQuestion } from '../../features/game/game.types';

const RUNS = 150;
const digits = (n: number) => String(n).length;

function tiers(level: Level): (1 | 2 | 3)[] {
  return tiersAt(level) === 2 ? [1, 2] : [1, 2, 3];
}

describe('ladder questions', () => {
  it('keeps every tier inside its level: levels 1 and 2 have two tiers', () => {
    expect(tierWithin(1, 3)).toBe(2);
    expect(tierWithin(2, 3)).toBe(2);
    expect(tierWithin(3, 3)).toBe(3);
    const question = generateLadderQuestion('Addition', 1, 3);
    expect(question.difficulty).toBe(2);
    expect(question.level).toBe(1);
  });

  it('always offers four different options with the right one among them', () => {
    for (const skill of ['Addition', 'Subtraction', 'Multiplication', 'Division']) {
      for (const level of LADDER_LEVELS) {
        for (const tier of tiers(level)) {
          for (let run = 0; run < 40; run++) {
            const q = generateLadderQuestion(skill, level, tier);
            expect(q.options).toHaveLength(4);
            expect(new Set(q.options).size).toBe(4);
            expect(q.correctIndex).toBeGreaterThanOrEqual(0);
            expect(q.level).toBe(level);
            expect(q.difficulty).toBe(tier);
            for (const option of q.options) expect(Number(option)).toBeGreaterThanOrEqual(0);
          }
        }
      }
    }
  });

  describe('addition', () => {
    it.each(LADDER_LEVELS)('level %i uses numbers of that many digits and the tier\'s carries', (level) => {
      for (const tier of tiers(level)) {
        for (let run = 0; run < RUNS; run++) {
          const q = generateLadderQuestion('Addition', level, tier).questionData as ColumnQuestion;
          const carries = countCarries(q.topNumber, q.bottomNumber);
          expect(digits(q.topNumber)).toBe(level);
          if (level < 5) expect(digits(q.bottomNumber)).toBe(level);
          else expect(digits(q.bottomNumber)).toBeGreaterThanOrEqual(4);
          expect(q.answer).toBe(q.topNumber + q.bottomNumber);
          expect(q.answer).toBeLessThanOrEqual(MAX_VALUE);
          if (tier === 1) expect(carries).toBe(0);
          else if (tier === 2 && level >= 3) expect(carries).toBe(1);
          else if (tier === 2) expect(carries).toBeGreaterThanOrEqual(1);
          else expect(carries).toBeGreaterThanOrEqual(2);
          // Above level 1 the sum keeps the level's digits, except where the original bank allows more.
          if (level === 1 && tier === 1) expect(q.answer).toBeLessThanOrEqual(9);
          if (level === 1 && tier === 2) expect(q.answer).toBeGreaterThanOrEqual(10);
          if (level >= 2 && level <= 4) expect(digits(q.answer)).toBe(level);
        }
      }
    });
  });

  describe('subtraction', () => {
    it.each(LADDER_LEVELS)('level %i keeps the difference positive and the tier\'s borrows', (level) => {
      for (const tier of tiers(level)) {
        for (let run = 0; run < RUNS; run++) {
          const q = generateLadderQuestion('Subtraction', level, tier).questionData as ColumnQuestion;
          const borrows = countBorrows(q.topNumber, q.bottomNumber);
          expect(q.answer).toBe(q.topNumber - q.bottomNumber);
          expect(q.answer).toBeGreaterThan(0);
          if (level === 1) {
            // A fact within 20: 9 − 4, or a teen number across ten (12 − 5).
            expect(q.answer).toBeLessThanOrEqual(9);
            expect(borrows).toBe(tier === 1 ? 0 : 1);
          } else {
            expect(digits(q.topNumber)).toBe(level);
            if (level <= 4) expect(digits(q.answer)).toBe(level);
            if (tier === 1) expect(borrows).toBe(0);
            else if (tier === 2) expect(borrows).toBe(1);
            else expect(borrows).toBeGreaterThanOrEqual(2);
          }
        }
      }
    });
  });

  describe('multiplication', () => {
    it.each(LADDER_LEVELS)('level %i multiplies a %i-digit number by one digit', (level) => {
      for (const tier of tiers(level)) {
        for (let run = 0; run < RUNS; run++) {
          const q = generateLadderQuestion('Multiplication', level, tier).questionData as ColumnQuestion;
          expect(digits(q.topNumber)).toBe(level);
          expect(digits(q.bottomNumber)).toBe(1);
          expect(q.answer).toBe(q.topNumber * q.bottomNumber);
          expect(q.answer).toBeLessThanOrEqual(MAX_VALUE);
          if (level === 1) {
            // Problem-size effect: tier 1 facts use factors 2–5, tier 2 a factor of 6–9.
            const largest = Math.max(q.topNumber, q.bottomNumber);
            if (tier === 1) expect(largest).toBeLessThanOrEqual(5);
            else expect(largest).toBeGreaterThanOrEqual(6);
          } else {
            const carries = countMultiplyCarries(q.topNumber, q.bottomNumber);
            if (tier === 1) expect(carries).toBe(0);
            else if (tier === 2) expect(carries).toBe(1);
            else expect(carries).toBeGreaterThanOrEqual(2);
          }
        }
      }
    });
  });

  describe('division', () => {
    it.each(LADDER_LEVELS)('level %i divides a number of the level\'s size by the tier\'s divisor', (level) => {
      for (const tier of tiers(level)) {
        for (let run = 0; run < RUNS; run++) {
          const q = generateLadderQuestion('Division', level, tier).questionData as LongDivisionQuestion;
          expect(q.quotient * q.divisor + q.remainder).toBe(q.dividend);
          if (level === 1) {
            // The inverse of a times-table fact, always exact.
            expect(q.remainder).toBe(0);
            expect(q.divisor).toBeLessThanOrEqual(9);
            expect(q.quotient).toBeLessThanOrEqual(9);
            expect(['quotient_digit', 'product']).toContain(q.missingTarget);
            continue;
          }
          expect(digits(q.dividend)).toBe(level);
          if (tier === 1) {
            expect(q.divisor).toBeLessThanOrEqual(5);
            expect(q.remainder).toBe(0);
          } else if (tier === 2) {
            expect(q.divisor).toBeGreaterThanOrEqual(4);
            expect(q.divisor).toBeLessThanOrEqual(9);
            expect(q.remainder).toBeGreaterThan(0);
          } else {
            expect(digits(q.divisor)).toBe(2);
          }
        }
      }
    });
  });
});
