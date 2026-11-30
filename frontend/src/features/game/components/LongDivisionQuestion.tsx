import { useState, type CSSProperties, type ReactNode } from 'react';
import { ChosenAnswerContext } from './chosenAnswer';
import { ChallengeHint, DigitCell, HintHighlight, LongDivisionQuestion as LongDivisionQuestionData } from '../types/game.types';
import { ChallengeTimer } from './ChallengeTimer';
import { QuestionHelp, isHintHighlighted } from './QuestionHelp';
import { useChallengeDeadline } from '../hooks/useChallengeDeadline';
import { QuestionWindow } from './QuestionWindow';
import { AnswerNotes } from './AnswerNotes';
import './LongDivisionQuestion.css';
import './QuestionCard.css';

interface Props {
  question: LongDivisionQuestionData;
  options: string[];
  onAnswer: (selectedIndex: number) => boolean | void;
  disabled?: boolean;
  expiresAt: number;
  timeLimit: number;
  hint?: ChallengeHint | null;
  onRequestHint?: () => Promise<void>;
  /** This learner's hints left this match, when the server sent it. */
  hintsRemaining?: number;
  revealedAnswer?: string | null;
  /** Once graded: the verdict, shown in place of the hint and the choices. */
  result?: ReactNode;
}

/**
 * Renders the long-division staircase.
 *
 * All layout is computed server-side and arrives as padded cell arrays, because
 * the visible work has to stop exactly at the step the player must complete —
 * any row below it can be solved backwards to recover the hidden value.
 */
export function LongDivisionQuestion({
  question,
  options,
  onAnswer,
  disabled,
  expiresAt,
  timeLimit,
  hint,
  onRequestHint,
  hintsRemaining,
  revealedAnswer,
  result,
}: Props) {
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [answered, setAnswered] = useState(false);
  const expired = useChallengeDeadline(expiresAt, timeLimit);

  const handleSelect = (index: number) => {
    if (disabled || answered || (timeLimit > 0 && Date.now() >= expiresAt)) return;
    if (onAnswer(index) === false) return;
    setSelectedOption(index);
    setAnswered(true);
  };

  const cellContent = (cell: DigitCell) =>
    cell === '?' && revealedAnswer ? revealedAnswer : cell;

  const renderRow = (
    cells: DigitCell[],
    keyPrefix: string,
    row: HintHighlight['row'],
    extraClass = '',
    stepIndex?: number,
  ) =>
    cells.map((cell, col) => {
      // A revealed product or difference can be longer than its one '?' box.
      const revealedDigits = cell === '?' && revealedAnswer ? revealedAnswer.length : 1;
      return (
        <span
          key={`${keyPrefix}-${col}`}
          className={`ld-cell ${extraClass} ${cell !== '' && isHintHighlighted(hint, row, col, stepIndex) ? 'question-hint-highlight' : ''} ${cell === '?' ? 'ld-target' : ''} ${cell === '?' && revealedAnswer ? 'ld-revealed' : ''} ${revealedDigits > 1 ? 'ld-target-revealed' : ''}`}
          style={revealedDigits > 1 ? { '--digits': revealedDigits } as CSSProperties : undefined}
        >
          {cellContent(cell)}
        </span>
      );
    });

  return (
    <div className={`long-division-question question-card${result ? ' question-card--graded' : ''}`}>
      {timeLimit > 0 && !result && <ChallengeTimer expiresAt={expiresAt} totalSeconds={timeLimit} paused={answered} />}

      <QuestionWindow>
      <div className={`ld-container ${question.divisor >= 10 ? 'ld-wide-divisor' : ''}`}>
        {/* Quotient sits above the dividend, one digit per column */}
        <div className="ld-row ld-quotient-row">
          <span className="ld-cell" />
          {renderRow(question.quotientCells, 'q', 'quotient', 'ld-quotient-digit')}
        </div>

        {/* Divisor, division house, dividend */}
        <div className="ld-row ld-dividend-row">
          <span className={`ld-cell ld-divisor ${isHintHighlighted(hint, 'divisor') ? 'question-hint-highlight' : ''}`}>{question.divisor}</span>
          <svg className="ld-house-bracket" viewBox="0 0 12 34" aria-hidden="true">
            <path
              d="M 2 32 C 9 23 9 9 2 1.5 L 12 1.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {question.dividendCells.map((digit, col) => (
            <span key={`d-${col}`} className={`ld-cell ld-dividend-digit ${isHintHighlighted(hint, 'dividend', col) ? 'question-hint-highlight' : ''}`}>
              {digit}
            </span>
          ))}
        </div>

        {/* Staircase — only the steps the player has reached */}
        <div className="ld-steps">
          {question.steps.map((step, idx) => (
            <div key={`step-${idx}`} className="ld-step">
              <div className="ld-row ld-product-row">
                <span className="ld-cell ld-minus">{step.showMinus ? '−' : ''}</span>
                {renderRow(step.productCells, `p${idx}`, 'product', 'ld-step-digit', idx)}
              </div>

              <div className="ld-row ld-step-line-row">
                <span className="ld-cell" />
                {step.productCells.map((_, col) => (
                  <span
                    key={`l${idx}-${col}`}
                    className={`ld-cell ${
                      col >= step.lineFrom && col <= step.lineTo ? 'ld-line-cell' : ''
                    }`}
                  />
                ))}
              </div>

              {step.resultCells && (
                <div className="ld-row ld-result-row">
                  <span className="ld-cell" />
                  {renderRow(step.resultCells, `r${idx}`, 'result', 'ld-step-digit', idx)}
                </div>
              )}
            </div>
          ))}

          {question.remainderCell !== null && (
            <div className="ld-remainder-row">
              <span className="ld-remainder-label">Remainder</span>
              <span
                className={`ld-remainder-val ${isHintHighlighted(hint, 'remainder') ? 'question-hint-highlight' : ''} ${
                  question.remainderCell === '?' ? 'ld-target' : ''
                } ${question.remainderCell === '?' && revealedAnswer ? 'ld-revealed' : ''}`}
              >
                {cellContent(question.remainderCell)}
              </span>
            </div>
          )}
        </div>
      </div>
      </QuestionWindow>

      {result ? (
        <ChosenAnswerContext.Provider value={selectedOption === null ? null : options[selectedOption] ?? null}>
          {result}
        </ChosenAnswerContext.Provider>
      ) : (
        <>
          <QuestionHelp hint={hint} onRequestHint={onRequestHint} hintsRemaining={hintsRemaining}
            disabled={!!disabled || answered || expired} expiresAt={expiresAt} timeLimit={timeLimit} />
          <AnswerNotes options={options} kind="division" selected={selectedOption} revealed={revealedAnswer}
            locked={!!disabled || answered || expired} onSelect={handleSelect} />
        </>
      )}
    </div>
  );
}
