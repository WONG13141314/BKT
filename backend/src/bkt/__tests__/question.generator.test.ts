import {
  MAX_VALUE,
  borrowsAcrossZero,
  countBorrows,
  countCarries,
  countMultiplyCarries,
  generateQuestion,
  generateQuestionBank,
} from '../question.generator';
import type { ColumnQuestion, LongDivisionQuestion } from '../../features/game/game.types';

function withSeededRandom<T>(seed: number, action: () => T): T {
  const originalRandom = Math.random;
  let state = seed;
  Math.random = () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };

  try {
    return action();
  } finally {
    Math.random = originalRandom;
  }
}

/** Many questions of one skill and tier, from a fixed seed so a failure repeats. */
function bank<T extends ColumnQuestion | LongDivisionQuestion>(skill: string, tier: 1 | 2 | 3, size = 400) {
  return withSeededRandom(0xA11CE + tier, () =>
    Array.from({ length: size }, () => generateQuestion(skill, tier))
  ).map((question) => ({ question, data: question.questionData as T }));
}

const digitCount = (value: number) => String(value).length;

describe('Question Generator — Mathopoly', () => {
  describe('generateQuestion', () => {
    const skills = ['Addition', 'Subtraction', 'Multiplication', 'Division'];
    const difficulties: (1 | 2 | 3)[] = [1, 2, 3];

    for (const skill of skills) {
      for (const diff of difficulties) {
        it(`should generate a valid ${skill} question at difficulty ${diff}`, () => {
          const q = generateQuestion(skill, diff);

          expect(q.text).toBeTruthy();
          expect(q.options).toHaveLength(4);
          expect(q.correctIndex).toBeGreaterThanOrEqual(0);
          expect(q.correctIndex).toBeLessThan(4);
          expect(q.difficulty).toBe(diff);
          expect(q.skillName).toBe(skill);
        });
      }
    }

    it.each([0, 0.2, 0.5, 0.999])('finishes when every random draw is %s', (value) => {
      // Other suites pin Math.random to one value. A loop that waits for a
      // "new" random number would then never end.
      const originalRandom = Math.random;
      Math.random = () => value;
      try {
        for (const skill of skills) {
          for (const diff of difficulties) {
            const q = generateQuestion(skill, diff);
            expect(new Set(q.options).size).toBe(4);
          }
        }
      } finally {
        Math.random = originalRandom;
      }
    });

    it('should throw for unknown skill', () => {
      expect(() => generateQuestion('UnknownSkill', 1)).toThrow();
    });

    it('should generate column questions for Addition', () => {
      const q = generateQuestion('Addition', 1);
      expect(q.questionData.type).toBe('column');
      if (q.questionData.type === 'column') {
        expect(q.questionData.operation).toBe('+');
      }
    });

    it('should generate column questions for Subtraction', () => {
      const q = generateQuestion('Subtraction', 2);
      expect(q.questionData.type).toBe('column');
      if (q.questionData.type === 'column') {
        expect(q.questionData.operation).toBe('-');
      }
    });

    it('should generate column questions for Multiplication', () => {
      const q = generateQuestion('Multiplication', 1);
      expect(q.questionData.type).toBe('column');
      if (q.questionData.type === 'column') {
        expect(q.questionData.operation).toBe('×');
      }
    });

    it('should generate long division questions for Division', () => {
      const q = generateQuestion('Division', 1);
      expect(q.questionData.type).toBe('long_division');
      if (q.questionData.type === 'long_division') {
        expect(q.questionData.divisor).toBeGreaterThan(0);
        expect(q.questionData.steps.length).toBeGreaterThan(0);
      }
    });

  });

  describe('counting the written work', () => {
    it('counts the columns that carry in an addition', () => {
      expect(countCarries(342, 156)).toBe(0);
      expect(countCarries(3476, 2318)).toBe(1);
      expect(countCarries(47_586, 25_847)).toBe(4);
      // A carry that only exists because of the carry before it still counts.
      expect(countCarries(199, 1)).toBe(2);
    });

    it('counts the columns that borrow in a subtraction', () => {
      expect(countBorrows(786, 342)).toBe(0);
      expect(countBorrows(5273, 2148)).toBe(1);
      expect(countBorrows(40_003, 12_567)).toBe(4);
    });

    it('spots a borrow that has to pass through a zero', () => {
      expect(borrowsAcrossZero(40_003, 12_567)).toBe(true);
      expect(borrowsAcrossZero(5273, 2148)).toBe(false);
      // The zero is never borrowed from here.
      expect(borrowsAcrossZero(5073, 2041)).toBe(false);
    });

    it('counts the carries when multiplying by one digit', () => {
      expect(countMultiplyCarries(123, 3)).toBe(0);
      expect(countMultiplyCarries(347, 6)).toBe(2);
      expect(countMultiplyCarries(4786, 7)).toBe(3);
    });
  });

  describe('Year 4 tiers (within 100 000)', () => {
    it('never issues a number above 100 000', () => {
      for (const skill of ['Addition', 'Subtraction', 'Multiplication', 'Division']) {
        for (const tier of [1, 2, 3] as const) {
          for (const { data } of bank(skill, tier, 200)) {
            const values = data.type === 'column'
              ? [data.topNumber, data.bottomNumber, data.answer]
              : [data.dividend, data.divisor, data.quotient];
            for (const value of values) {
              expect(value).toBeGreaterThanOrEqual(0);
              expect(value).toBeLessThanOrEqual(MAX_VALUE);
            }
          }
        }
      }
    });

    it('addition: 3-digit no carry, 4-digit one carry, 5-digit two or more', () => {
      for (const { data } of bank<ColumnQuestion>('Addition', 1)) {
        expect([digitCount(data.topNumber), digitCount(data.bottomNumber), digitCount(data.answer)]).toEqual([3, 3, 3]);
        expect(countCarries(data.topNumber, data.bottomNumber)).toBe(0);
      }
      for (const { data } of bank<ColumnQuestion>('Addition', 2)) {
        expect([digitCount(data.topNumber), digitCount(data.bottomNumber), digitCount(data.answer)]).toEqual([4, 4, 4]);
        expect(countCarries(data.topNumber, data.bottomNumber)).toBe(1);
      }
      for (const { data } of bank<ColumnQuestion>('Addition', 3)) {
        expect(digitCount(data.topNumber)).toBe(5);
        expect(digitCount(data.bottomNumber)).toBeGreaterThanOrEqual(4);
        expect(countCarries(data.topNumber, data.bottomNumber)).toBeGreaterThanOrEqual(2);
      }
    });

    it('subtraction: 3-digit no borrow, 4-digit one borrow, 5-digit two or more', () => {
      for (const { data } of bank<ColumnQuestion>('Subtraction', 1)) {
        expect([digitCount(data.topNumber), digitCount(data.bottomNumber), digitCount(data.answer)]).toEqual([3, 3, 3]);
        expect(countBorrows(data.topNumber, data.bottomNumber)).toBe(0);
      }
      for (const { data } of bank<ColumnQuestion>('Subtraction', 2)) {
        expect([digitCount(data.topNumber), digitCount(data.bottomNumber)]).toEqual([4, 4]);
        expect(countBorrows(data.topNumber, data.bottomNumber)).toBe(1);
        expect(data.answer).toBeGreaterThan(0);
      }
      const hard = bank<ColumnQuestion>('Subtraction', 3);
      for (const { data } of hard) {
        expect(digitCount(data.topNumber)).toBe(5);
        expect(digitCount(data.bottomNumber)).toBeGreaterThanOrEqual(4);
        expect(countBorrows(data.topNumber, data.bottomNumber)).toBeGreaterThanOrEqual(2);
        expect(data.answer).toBeGreaterThan(0);
      }
      // Borrowing across zeros is part of the hard tier, not all of it.
      const acrossZeros = hard.filter(({ data }) => borrowsAcrossZero(data.topNumber, data.bottomNumber)).length;
      expect(acrossZeros).toBeGreaterThan(hard.length * 0.2);
      expect(acrossZeros).toBeLessThan(hard.length * 0.9);
    });

    it('multiplication: always by one digit, with more carrying in each tier', () => {
      for (const { data } of bank<ColumnQuestion>('Multiplication', 1)) {
        expect(digitCount(data.topNumber)).toBeGreaterThanOrEqual(2);
        expect(digitCount(data.topNumber)).toBeLessThanOrEqual(3);
        expect(data.bottomNumber).toBeGreaterThanOrEqual(2);
        expect(data.bottomNumber).toBeLessThanOrEqual(5);
        expect(countMultiplyCarries(data.topNumber, data.bottomNumber)).toBeLessThanOrEqual(1);
      }
      for (const { data } of bank<ColumnQuestion>('Multiplication', 2)) {
        expect(digitCount(data.topNumber)).toBeGreaterThanOrEqual(3);
        expect(digitCount(data.topNumber)).toBeLessThanOrEqual(4);
        expect(digitCount(data.bottomNumber)).toBe(1);
        expect(countMultiplyCarries(data.topNumber, data.bottomNumber)).toBeGreaterThanOrEqual(1);
      }
      for (const { data } of bank<ColumnQuestion>('Multiplication', 3)) {
        expect(digitCount(data.topNumber)).toBeGreaterThanOrEqual(4);
        expect(digitCount(data.topNumber)).toBeLessThanOrEqual(5);
        expect(digitCount(data.bottomNumber)).toBe(1);
        expect(countMultiplyCarries(data.topNumber, data.bottomNumber)).toBeGreaterThanOrEqual(3);
      }
    });

    it('division: 3-digit exact, 4-digit with a remainder, then a 2-digit divisor', () => {
      for (const { data } of bank<LongDivisionQuestion>('Division', 1)) {
        expect(digitCount(data.dividend)).toBe(3);
        expect(digitCount(data.divisor)).toBe(1);
        expect(data.remainder).toBe(0);
      }
      for (const { data } of bank<LongDivisionQuestion>('Division', 2)) {
        expect(digitCount(data.dividend)).toBe(4);
        expect(digitCount(data.divisor)).toBe(1);
        expect(data.remainder).toBeGreaterThan(0);
      }
      const targets = new Set<string>();
      for (const { data } of bank<LongDivisionQuestion>('Division', 3)) {
        expect(digitCount(data.dividend)).toBeGreaterThanOrEqual(4);
        expect(digitCount(data.divisor)).toBe(2);
        expect(data.divisor % 10).not.toBe(0);
        targets.add(data.missingTarget);
      }
      expect(targets).toEqual(new Set(['quotient_digit', 'product', 'subtraction_result', 'remainder']));
    });

    it('records the number of regroupings with each column question', () => {
      for (const { data } of bank<ColumnQuestion>('Subtraction', 3, 100)) {
        expect(data.regroupings).toBe(countBorrows(data.topNumber, data.bottomNumber));
        expect(data.hasRegrouping).toBe(true);
      }
      for (const { data } of bank<ColumnQuestion>('Addition', 1, 100)) {
        expect(data.regroupings).toBe(0);
        expect(data.hasRegrouping).toBe(false);
      }
    });
  });

  describe('question formats', () => {
    it('asks for the whole answer or one missing digit, never a whole missing number', () => {
      const formats: Record<string, number> = {};
      for (const skill of ['Addition', 'Subtraction', 'Multiplication']) {
        for (const tier of [1, 2, 3] as const) {
          for (const { data } of bank<ColumnQuestion>(skill, tier)) {
            formats[data.missingPosition] = (formats[data.missingPosition] ?? 0) + 1;
            // Multiplication always asks for the product.
            if (skill === 'Multiplication') expect(data.missingPosition).toBe('answer');
          }
        }
      }

      expect(Object.keys(formats).sort()).toEqual(['answer', 'internal_digit']);
      // The whole answer is the main format.
      expect(formats.answer).toBeGreaterThan(formats.internal_digit * 2);
    });

    it('hides a digit that sits inside the number, above the ones from medium up', () => {
      for (const skill of ['Addition', 'Subtraction']) {
        for (const tier of [2, 3] as const) {
          for (const { data } of bank<ColumnQuestion>(skill, tier)) {
            if (data.missingPosition !== 'internal_digit') continue;
            expect(data.missingDigitPlace).not.toBe('ones');
            const row = data.missingDigitRow === 'bottom' ? data.bottomNumber : data.topNumber;
            const places = ['ones', 'tens', 'hundreds', 'thousands', 'ten_thousands'];
            expect(places.indexOf(data.missingDigitPlace!)).toBeLessThan(digitCount(row));
          }
        }
      }
    });

    it('gives every wrong whole answer the same last digit as the right one', () => {
      for (const skill of ['Addition', 'Subtraction', 'Multiplication']) {
        for (const tier of [1, 2, 3] as const) {
          for (const { question, data } of bank<ColumnQuestion>(skill, tier, 200)) {
            if (data.missingPosition !== 'answer') continue;
            const lastDigits = new Set(question.options.map((option) => option.slice(-1)));
            expect(lastDigits.size).toBe(1);
            // Nor can a rough estimate: every option has as many digits.
            const lengths = new Set(question.options.map((option) => option.length));
            expect(lengths.size).toBe(1);
            expect(new Set(question.options).size).toBe(4);
          }
        }
      }
    });

    it('never asks a division step whose answer is already on the screen', () => {
      for (const tier of [1, 2, 3] as const) {
        for (const { data } of bank<LongDivisionQuestion>('Division', tier)) {
          const step = data.steps[data.missingStepIndex];
          if (data.missingTarget === 'product') expect(step.quotientDigit).toBeGreaterThanOrEqual(2);
          if (data.missingTarget === 'subtraction_result') expect(step.quotientDigit).toBeGreaterThanOrEqual(1);
          if (data.missingTarget === 'remainder') {
            expect(data.remainder).toBeGreaterThan(0);
            expect(step.quotientDigit).toBeGreaterThanOrEqual(1);
          }
        }
      }
    });
  });

  describe('generateQuestionBank', () => {
    it('should generate the expected number of questions', () => {
      const bank = generateQuestionBank(5); // 4 skills × 3 difficulties × 5 = 60
      expect(bank).toHaveLength(60);
    });

    it('should cover all 4 core skills', () => {
      const bank = generateQuestionBank(2);
      const skills = new Set(bank.map((q) => q.skillName));
      expect(skills.size).toBe(4);
      expect(skills).toEqual(new Set(['Addition', 'Subtraction', 'Multiplication', 'Division']));
    });

    it('should cover all difficulty levels', () => {
      const bank = generateQuestionBank(2);
      const diffs = new Set(bank.map((q) => q.difficulty));
      expect(diffs).toEqual(new Set([1, 2, 3]));
    });

    it('should generate mathematically valid questions where options[correctIndex] matches the missing target', () => {
      // Stress test 500 generated questions across all skills & difficulties
      for (let i = 0; i < 500; i++) {
        const skills = ['Addition', 'Subtraction', 'Multiplication', 'Division'];
        const diff = (Math.floor(Math.random() * 3) + 1) as 1 | 2 | 3;
        const skill = skills[Math.floor(Math.random() * skills.length)];
        const q = generateQuestion(skill, diff);

        expect(q.options).toHaveLength(4);
        expect(new Set(q.options).size).toBe(4);
        const chosenOption = Number(q.options[q.correctIndex]);
        expect(Number.isFinite(chosenOption)).toBe(true);

        if (q.questionData.type === 'column') {
          const cd = q.questionData;
          if (cd.missingPosition === 'answer') {
            expect(chosenOption).toBe(cd.answer);
          } else if (cd.missingPosition === 'top_operand') {
            expect(chosenOption).toBe(cd.topNumber);
          } else if (cd.missingPosition === 'bottom_operand') {
            expect(chosenOption).toBe(cd.bottomNumber);
          } else if (cd.missingPosition === 'internal_digit') {
            const rowNumber = cd.missingDigitRow === 'bottom' ? cd.bottomNumber : cd.topNumber;
            const places = ['ones', 'tens', 'hundreds', 'thousands', 'ten_thousands', 'hundred_thousands'];
            const unit = 10 ** places.indexOf(cd.missingDigitPlace!);
            expect(chosenOption).toBe(Math.floor(rowNumber / unit) % 10);
          }
        } else if (q.questionData.type === 'long_division') {
          const ld = q.questionData;
          const step = ld.steps[ld.missingStepIndex];

          // The algorithm itself must be internally consistent
          expect(ld.divisor * ld.quotient + ld.remainder).toBe(ld.dividend);

          if (ld.missingTarget === 'quotient_digit') {
            expect(chosenOption).toBe(step.quotientDigit);
          } else if (ld.missingTarget === 'product') {
            expect(chosenOption).toBe(step.product);
          } else if (ld.missingTarget === 'subtraction_result') {
            expect(chosenOption).toBe(step.subtractionResult);
          } else if (ld.missingTarget === 'remainder') {
            expect(chosenOption).toBe(ld.remainder);
          }
        }
      }
    });
  });

});
