import { ArrowRight, Coins, Lightbulb } from 'lucide-react';
import { useContext, useEffect, useRef } from 'react';
import { ChosenAnswerContext } from './chosenAnswer';
import type { AnswerResult } from '../types/game.types';
import { celebrateCorrect, clearCelebration } from './celebrate';
import './AnswerFeedback.css';

interface Props {
  result: Pick<AnswerResult, 'isCorrect' | 'timedOut' | 'correctAnswer'> & Partial<Pick<AnswerResult, 'reward' | 'feedback' | 'streakCount'>>;
  onContinue?: () => void;
  /** The button's words; "Continue" unless said otherwise. */
  continueLabel?: string;
  continueDisabled?: boolean;
  inDuel?: boolean;
}

/**
 * The verdict, stamped onto the question card: a big stamp, a short cheer,
 * what was won, and the worked line. The right answer itself is written into
 * the card's maths window above it, in green.
 */
export function AnswerFeedback({ result, onContinue, continueLabel = 'Continue', continueDisabled, inDuel }: Props) {
  const chosen = useContext(ChosenAnswerContext);
  const tone = result.isCorrect ? 'right' : result.timedOut ? 'late' : 'wrong';
  const outcome = result.isCorrect ? 'Correct' : result.timedOut ? "Time's up" : 'Not quite';
  const streak = result.streakCount ?? 0;
  const cheer = result.isCorrect
    ? streak >= 3 ? `${streak} right in a row. You are on fire!` : streak === 2 ? 'Two right in a row!' : 'Great maths!'
    : result.timedOut
      ? 'The clock won this time.'
      : chosen && chosen !== result.correctAnswer
        ? `Good try! You chose ${chosen}.`
        : 'Good try! Look at the green answer above.';
  const reward = result.reward && result.reward.type !== 'NONE' ? result.reward.description : '';

  // A right answer gets real confetti, once, as the stamp lands.
  const stampRef = useRef<HTMLHeadingElement>(null);
  const celebrated = useRef<object | null>(null);
  useEffect(() => {
    if (!result.isCorrect) clearCelebration();
    if (!result.isCorrect || inDuel || celebrated.current === result) return;
    celebrated.current = result;
    const timer = window.setTimeout(() => celebrateCorrect(stampRef.current, streak), 140);
    return () => window.clearTimeout(timer);
  }, [result, inDuel, streak]);

  return (
    <section className={`answer-verdict answer-verdict--${tone}${inDuel ? ' answer-verdict--duel' : ''}`}
      role="status" aria-live="polite" aria-atomic="true">
      <div className="answer-verdict__top">
        <h3 ref={stampRef} className="answer-verdict__stamp">{inDuel ? `Your answer: ${outcome}` : outcome}</h3>
        {!inDuel && <p className="answer-verdict__cheer">{cheer}</p>}
      </div>
      {!result.isCorrect && result.correctAnswer && (
        <p className="answer-verdict__answer">The missing value was <strong>{result.correctAnswer}</strong>.</p>
      )}
      {reward && (
        <p className="answer-verdict__reward"><Coins size={18} aria-hidden="true" /><span>{reward}</span></p>
      )}
      {result.feedback && (
        <p className="answer-verdict__worked"><Lightbulb size={17} aria-hidden="true" /><span>{result.feedback}</span></p>
      )}
      {onContinue && (
        <button type="button" className="answer-feedback__continue" onClick={onContinue} disabled={continueDisabled} autoFocus>
          {continueLabel}
          <ArrowRight size={18} aria-hidden="true" />
        </button>
      )}
    </section>
  );
}
