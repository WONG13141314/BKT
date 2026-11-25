import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ColumnQuestion } from './ColumnQuestion';
import { LongDivisionQuestion } from './LongDivisionQuestion';
import type { ColumnQuestion as ColumnData, LongDivisionQuestion as DivisionData } from '../types/game.types';

// Year 4 questions reach five digits and two-digit divisors. These check that
// the layouts grow with the numbers instead of assuming three columns.

const answer = (onAnswer = vi.fn()) => ({ onAnswer, expiresAt: Date.now() + 60_000, timeLimit: 60 });

describe('question layouts for Year 4 numbers', () => {
  const fiveDigitSum: ColumnData = {
    type: 'column', operation: '+',
    columns: ['ten_thousands', 'thousands', 'hundreds', 'tens', 'ones'],
    topCells: ['4', '7', '5', '8', '6'],
    bottomCells: ['2', '5', '8', '4', '7'],
    answerCells: ['?'],
    hiddenRow: 'answer',
  };

  it('lines up a five-digit sum and sizes the answer box to its columns', () => {
    const { container } = render(
      <ColumnQuestion question={fiveDigitSum} options={['73433', '73333', '72433', '63433']} {...answer()} />
    );

    expect(container.querySelectorAll('.column-top .digit-cell')).toHaveLength(5);
    expect(container.querySelectorAll('.column-bottom .digit-cell')).toHaveLength(5);
    // The answer box reads its width from the number of columns.
    const stack = container.querySelector<HTMLElement>('.column-stack')!;
    expect(stack.style.getPropertyValue('--columns')).toBe('5');
    expect(container.querySelector('.column-answer .operand-box')).toHaveTextContent('?');
  });

  it('shows a revealed five-digit answer inside the box', () => {
    const { container } = render(
      <ColumnQuestion question={fiveDigitSum} options={['73433', '73333', '72433', '63433']}
        revealedAnswer="73433" {...answer()} />
    );
    expect(container.querySelector('.column-answer .operand-box')).toHaveTextContent('73433');
  });

  it('keeps a shorter bottom number lined up by place', () => {
    const question: ColumnData = {
      ...fiveDigitSum, operation: '-',
      topCells: ['6', '0', '0', '0', '3'],
      bottomCells: ['', '2', '5', '6', '3'],
    };
    const { container } = render(
      <ColumnQuestion question={question} options={['57440', '57540', '58440', '57430']} {...answer()} />
    );
    const bottom = [...container.querySelectorAll('.column-bottom .digit-cell')].map((cell) => cell.textContent);
    expect(bottom).toEqual(['', '2', '5', '6', '3']);
  });

  const byTwoDigits: DivisionData = {
    type: 'long_division',
    divisor: 37,
    dividendCells: ['2', '6', '8', '7'],
    quotientCells: ['', '', '7', ''],
    steps: [{ productCells: ['', '', '?', ''], showMinus: true, lineFrom: 2, lineTo: 2, resultCells: null }],
    remainderCell: null,
  };

  it('widens the divisor column for a two-digit divisor', () => {
    const { container } = render(
      <LongDivisionQuestion question={byTwoDigits} options={['259', '222', '296', '219']} {...answer()} />
    );
    expect(container.querySelector('.ld-container')).toHaveClass('ld-wide-divisor');
    expect(container.querySelector('.ld-divisor')).toHaveTextContent('37');
    expect(container.querySelectorAll('.ld-dividend-digit')).toHaveLength(4);
  });

  it('keeps the narrow column for a one-digit divisor', () => {
    const { container } = render(
      <LongDivisionQuestion question={{ ...byTwoDigits, divisor: 7 }} options={['49', '42', '56', '39']} {...answer()} />
    );
    expect(container.querySelector('.ld-container')).not.toHaveClass('ld-wide-divisor');
  });

  it('lets a revealed three-digit product grow out of its one-digit box', () => {
    const { container } = render(
      <LongDivisionQuestion question={byTwoDigits} options={['259', '222', '296', '219']}
        revealedAnswer="259" {...answer()} />
    );
    const target = container.querySelector<HTMLElement>('.ld-target')!;
    expect(target).toHaveTextContent('259');
    expect(target).toHaveClass('ld-target-revealed');
    expect(target.style.getPropertyValue('--digits')).toBe('3');
  });
});
