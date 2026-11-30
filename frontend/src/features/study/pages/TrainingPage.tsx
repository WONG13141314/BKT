import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { ArrowRight, Loader2 } from 'lucide-react';
import { ApiError } from '../../../shared/utils/api';
import { usePlayer } from '../../auth/PlayerContext';
import { ColumnQuestion } from '../../game/components/ColumnQuestion';
import { LongDivisionQuestion } from '../../game/components/LongDivisionQuestion';
import { AnswerFeedback } from '../../game/components/AnswerFeedback';
import type { MathChallenge } from '../../game/types/game.types';
import { toDeviceClock } from '../../game/utils/serverClock';
import { studyService, type TrainingResult, type TrainingView } from '../study.service';
import './StudyPages.css';

/** Set once the pupil has read the intro, so a reload goes straight back to the questions. */
export const TRAINING_INTRO_KEY = 'mm.training-intro-seen';

/** A little after the time limit, so the server agrees the time is up. */
const EXPIRY_SLACK_MS = 300;

/**
 * The training round: twelve easy questions before the first game, the same
 * for every pupil. One question at a time, no hints. The pupil moves on when
 * they are ready, and the clock for a question starts only when it appears.
 */
export function TrainingPage() {
  const { player } = usePlayer();
  const [view, setView] = useState<TrainingView | null>(null);
  const [question, setQuestion] = useState<MathChallenge | null>(null);
  const [result, setResult] = useState<TrainingResult | null>(null);
  /** An answer that has not reached the server yet; `undefined` when there is none. */
  const [unsent, setUnsent] = useState<number | null | undefined>(undefined);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState('');
  const answeredRef = useRef(false);
  // The first question (and its clock) waits until the pupil has read what the round is.
  const [started, setStarted] = useState(() => !!player?.participantCode && sessionStorage.getItem(TRAINING_INTRO_KEY) === player.participantCode);

  const show = useCallback(async () => {
    setIsBusy(true);
    setError('');
    try {
      const next = await studyService.showTraining();
      answeredRef.current = false;
      setResult(null);
      setUnsent(undefined);
      setView(next);
      setQuestion(next.question ? toDeviceClock(next.question) : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the question.');
    } finally {
      setIsBusy(false);
    }
  }, []);

  const send = useCallback(async (challengeId: string, selectedIndex: number | null) => {
    answeredRef.current = true;
    setIsBusy(true);
    setError('');
    try {
      const graded = await studyService.answerTraining(challengeId, selectedIndex);
      setUnsent(undefined);
      setResult(graded.result);
      setView(graded);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // The server closed this question already; show whatever comes next.
        await show();
        return;
      }
      // Keep the answer, so the pupil can send the same one again.
      setUnsent(selectedIndex);
      setError(err instanceof Error ? err.message : 'Could not save your answer.');
    } finally {
      setIsBusy(false);
    }
  }, [show]);

  const isParticipant = !!player?.participantCode;
  useEffect(() => {
    if (isParticipant && started) void show();
  }, [isParticipant, started, show]);

  // Time ran out with no answer chosen: tell the server, which records it.
  useEffect(() => {
    if (!question || result) return;
    const timer = window.setTimeout(() => {
      if (!answeredRef.current) void send(question.id, null);
    }, Math.max(0, question.expiresAt - Date.now()) + EXPIRY_SLACK_MS);
    return () => window.clearTimeout(timer);
  }, [question, result, send]);

  if (!player?.participantCode) return <Navigate to="/study" replace />;

  if (!started) {
    const begin = () => {
      sessionStorage.setItem(TRAINING_INTRO_KEY, player.participantCode!);
      setStarted(true);
    };
    return (
      <main className="training-page">
        <section className="training-card training-card--done training-intro">
          <h1 className="heading-display">Training round</h1>
          <p>12 quick questions before you play.</p>
          <ul className="training-intro__list">
            <li>There is no score. Just try your best.</li>
            <li>Each question has a timer.</li>
            <li>Tap the answer you think is right.</li>
          </ul>
          <button type="button" className="training-next study-start" onClick={begin} autoFocus>
            Start
            <ArrowRight size={20} aria-hidden="true" />
          </button>
        </section>
      </main>
    );
  }

  const total = view?.total ?? 12;
  const done = view?.done ?? 0;
  // While the result of a question is on screen, that question is still "the current one".
  const number = Math.min(total, result ? done : done + 1);

  // Finished: the session page says what comes next (wait, or the first game).
  if (view?.complete && !result) return <Navigate to="/study/session" replace />;

  const handleAnswer = (index: number) => {
    if (!question || answeredRef.current) return false;
    void send(question.id, index);
    return true;
  };

  // The verdict is stamped onto the question card, as in the game.
  const verdict = result ? (
    <AnswerFeedback result={result} onContinue={() => void show()} continueDisabled={isBusy}
      continueLabel={view?.complete ? 'Finish' : 'Next question'} />
  ) : undefined;

  return (
    <main className="training-page">
      <section className="training-card">
        <header className="training-header">
          <h1 className="heading-display">Training round</h1>
          <p className="training-count">Question {number} of {total}</p>
          <ol className="training-steps" aria-hidden="true">
            {Array.from({ length: total }, (_, index) => (
              <li key={index} className={index < done ? 'is-done' : index === done && !result ? 'is-now' : ''} />
            ))}
          </ol>
        </header>

        <div className="training-body">
          {!question && (
            <div className="training-loading" role="status" aria-live="polite">
              <Loader2 size={28} className="icon-spin" aria-hidden="true" />
              <span>Loading…</span>
            </div>
          )}

          {question && question.questionData.type === 'column' && (
            <ColumnQuestion key={question.id} question={question.questionData} options={question.options}
              onAnswer={handleAnswer} disabled={isBusy || !!result} expiresAt={question.expiresAt}
              timeLimit={question.timeLimit} revealedAnswer={result?.correctAnswer ?? null} result={verdict} />
          )}
          {question && question.questionData.type === 'long_division' && (
            <LongDivisionQuestion key={question.id} question={question.questionData} options={question.options}
              onAnswer={handleAnswer} disabled={isBusy || !!result} expiresAt={question.expiresAt}
              timeLimit={question.timeLimit} revealedAnswer={result?.correctAnswer ?? null} result={verdict} />
          )}
        </div>

        {error && (
          <div className="training-error" role="alert">
            <p>{error}</p>
            <button type="button" className="training-next" disabled={isBusy}
              onClick={() => (question && unsent !== undefined ? void send(question.id, unsent) : void show())}>
              Try again
            </button>
          </div>
        )}

      </section>
    </main>
  );
}
