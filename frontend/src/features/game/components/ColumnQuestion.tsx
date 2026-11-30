import { useState, type CSSProperties, type ReactNode } from 'react';
import { ChosenAnswerContext } from './chosenAnswer';
import { ChallengeHint, ColumnQuestion as ColumnQuestionData, DigitCell, HintHighlight } from '../types/game.types';
import { ChallengeTimer } from './ChallengeTimer';
import { QuestionHelp, isHintHighlighted } from './QuestionHelp';
import { useChallengeDeadline } from '../hooks/useChallengeDeadline';
import { QuestionWindow } from './QuestionWindow';
import { AnswerNotes } from './AnswerNotes';
import './ColumnQuestion.css';
import './QuestionCard.css';

interface Props {
  question: ColumnQuestionData;
  options: string[];
  onAnswer: (selectedIndex: number) => boolean | void;
  disabled?: boolean;
  expiresAt: number;
  timeLimit: number;
  hint?: ChallengeHint | null;
  onRequestHint?: () => Promise<void>;
  /** This learner's hints left this match, when the server sent it. */
  hintsRemaining?: number;
  /** Once graded, the server tells us what belonged in the '?' box. */
  revealedAnswer?: string | null;
  /** Once graded: the verdict, shown in place of the hint and the choices. */
  result?: ReactNode;
}

/**
 * Renders the vertical (column) method. The server sends pre-laid-out cells —
 * it never sends the operands or the answer — so this component only decides
 * how a cell looks, never what it contains.
 */
export function ColumnQuestion({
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

  const renderCells = (cells: DigitCell[], rowLabel: HintHighlight['row']) => {
    // A whole answer has one box for each digit; once graded, each box takes its digit.
    const boxes = cells.filter((cell) => cell === '?').length;
    const digits = revealedAnswer && boxes > 1 ? revealedAnswer.padStart(boxes, ' ').slice(-boxes) : null;
    let box = 0;
    return cells.map((cell, i) => {
      const isTarget = cell === '?';
      const content = !isTarget ? cell : digits ? digits[box++] : revealedAnswer ?? cell;
      return (
        <span
          key={`${rowLabel}-${i}`}
          className={`digit-cell ${cell !== '' && isHintHighlighted(hint, rowLabel, i) ? 'question-hint-highlight' : ''} ${isTarget ? 'digit-target' : ''} ${isTarget && revealedAnswer ? 'digit-revealed' : ''} ${
            isTarget && cells.length === 1 ? 'operand-box' : ''
          }`}
        >
          {content}
        </span>
      );
    });
  };

  return (
    <div className={`column-question question-card${result ? ' question-card--graded' : ''}`}>
      {timeLimit > 0 && !result && <ChallengeTimer expiresAt={expiresAt} totalSeconds={timeLimit} paused={answered} />}

      <QuestionWindow>
      <div className="column-stack" style={{ '--columns': question.columns.length } as CSSProperties}>
        <div className="column-row column-top">
          <span className="operation-space" />
          {renderCells(question.topCells, 'top')}
        </div>

        <div className="column-row column-bottom">
          <span className="operation-symbol">
            {/* Drawn as a bar: the "−" character sat too low in this font, and "-" was too short. */}
            {question.operation === '-' ? <span className="operation-minus" role="img" aria-label="minus" /> : question.operation}
          </span>
          {renderCells(question.bottomCells, 'bottom')}
        </div>

        <div className="column-line" />

        <div className="column-row column-answer">
          <span className="operation-space" />
          {renderCells(question.answerCells, 'answer')}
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
          <AnswerNotes options={options} kind="column" selected={selectedOption} revealed={revealedAnswer}
            locked={!!disabled || answered || expired} onSelect={handleSelect} />
        </>
      )}
    </div>
  );
}
