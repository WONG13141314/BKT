import { useId, useRef, useState } from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';
import {
  studyService, type FeedbackForm, type PlayAgain, type Preference, type SkillRating,
} from '../study.service';
import './FeedbackScreen.css';

/**
 * PLACEHOLDER WORDING. The four enjoyment items are still being finalised by
 * the researcher. When the final wording goes in, change the version below too,
 * so answers to the two wordings can be told apart in the data.
 */
export const FEEDBACK_ITEMS_VERSION = 'placeholder-v1';
export const FEEDBACK_ITEMS = [
  'I enjoyed playing this game.',
  'This game was fun.',
  'This game was interesting.',
  'I liked playing this game.',
] as const;

const FACES = [1, 2, 3, 4, 5] as const;
const FACE_WORDS: Record<number, string> = {
  1: 'Not at all true', 2: 'A little true', 3: 'Somewhat true', 4: 'Mostly true', 5: 'Very true',
};

const PLAY_AGAIN: Array<[PlayAgain, string]> = [['YES', 'Yes'], ['MAYBE', 'Maybe'], ['NO', 'No']];
const RATINGS: Array<[SkillRating, string]> = [
  ['TOO_EASY', 'Too easy'], ['JUST_RIGHT', 'Just right'], ['TOO_HARD', 'Too hard'],
];
const PREFERENCES: Array<[Preference, string]> = [
  ['SOLO', 'With the computer'], ['MULTI', 'With classmates'], ['SAME', 'Both the same'],
];

/** One of five faces, from a frown (1) to a big smile (5). */
function Face({ value }: { value: number }) {
  // The mouth bends down for 1 and up for 5; 3 is a straight line.
  const bend = (value - 3) * 5;
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className="feedback-face__art">
      <circle cx="24" cy="24" r="21" fill="currentColor" stroke="#111" strokeWidth="3" />
      <circle cx="16.5" cy="19" r="3" fill="#111" />
      <circle cx="31.5" cy="19" r="3" fill="#111" />
      <path d={`M 14 31 Q 24 ${31 + bend} 34 31`} fill="none" stroke="#111" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

interface ChoiceProps<T extends string> {
  legend: string;
  options: Array<[T, string]>;
  value: T | null;
  onChange: (value: T) => void;
  /** Outlined in red after the pupil tried to finish without it. */
  missing?: boolean;
}

/** A question with a few word answers, one of which is picked. */
function Choice<T extends string>({ legend, options, value, onChange, missing = false }: ChoiceProps<T>) {
  return (
    <fieldset className={`feedback-question${missing ? ' is-missing' : ''}`}>
      <legend>{legend}</legend>
      <div className="feedback-choices" role="radiogroup" aria-label={legend}>
        {options.map(([option, label]) => (
          <button key={option} type="button" role="radio" aria-checked={value === option}
            className={`feedback-choice ${value === option ? 'is-picked' : ''}`}
            onClick={() => onChange(option)}>
            {label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

interface Props {
  form: FeedbackForm;
  /** Called once the answers are saved, to show the results. */
  onDone: () => void;
}

/**
 * The feedback screen: one page of faces and a few taps, shown after a study
 * game and before any results, so the result does not colour the answers.
 */
export function FeedbackScreen({ form, onDone }: Props) {
  const titleId = useId();
  const [enjoy, setEnjoy] = useState<Array<number | null>>(FEEDBACK_ITEMS.map(() => null));
  const [playAgain, setPlayAgain] = useState<PlayAgain | null>(null);
  const [ratings, setRatings] = useState<Record<string, SkillRating>>({});
  const [preference, setPreference] = useState<Preference | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState('');
  /** Set once the pupil taps Done too early, to mark what is still unanswered. */
  const [showMissing, setShowMissing] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  const complete = enjoy.every((face) => face !== null) && playAgain !== null &&
    form.skills.every((skill) => ratings[skill]) && (!form.askPreference || preference !== null);

  const submit = async () => {
    if (isBusy) return;
    if (!complete) {
      // Show which answers are missing and bring the first one into view.
      setShowMissing(true);
      window.requestAnimationFrame(() => {
        bodyRef.current?.querySelector('.is-missing')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      return;
    }
    setIsBusy(true);
    setError('');
    try {
      await studyService.sendFeedback({
        gameRef: form.gameRef,
        itemsVersion: FEEDBACK_ITEMS_VERSION,
        enjoy: enjoy as number[],
        playAgain: playAgain!,
        ratings: Object.fromEntries(form.skills.map((skill) => [skill, ratings[skill]])),
        preference: form.askPreference ? preference : null,
      });
      studyService.markFeedbackSent(form.gameRef);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your answers.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <main className="feedback-page">
      <section className="feedback-card" aria-labelledby={titleId}>
        <header className="feedback-header">
          <h1 id={titleId} className="heading-display">How was that game?</h1>
          <p>Tap the face that fits. There are no right or wrong answers.</p>
        </header>

        <div className="feedback-body" ref={bodyRef}>
          {FEEDBACK_ITEMS.map((item, index) => (
            <fieldset key={item}
              className={`feedback-question${showMissing && enjoy[index] === null ? ' is-missing' : ''}`}>
              <legend>{item}</legend>
              <div className="feedback-faces" role="radiogroup" aria-label={item}>
                {FACES.map((face) => (
                  <button key={face} type="button" role="radio" aria-checked={enjoy[index] === face}
                    aria-label={`${face} of 5: ${FACE_WORDS[face]}`}
                    className={`feedback-face feedback-face--${face} ${enjoy[index] === face ? 'is-picked' : ''}`}
                    onClick={() => setEnjoy((current) => current.map((old, i) => (i === index ? face : old)))}>
                    <Face value={face} />
                  </button>
                ))}
              </div>
              <div className="feedback-scale" aria-hidden="true">
                <span>{FACE_WORDS[1]}</span>
                <span>{FACE_WORDS[5]}</span>
              </div>
            </fieldset>
          ))}

          <Choice legend="Would you play this again?" options={PLAY_AGAIN} value={playAgain} onChange={setPlayAgain}
            missing={showMissing && playAgain === null} />

          {form.skills.map((skill) => (
            <Choice key={skill} legend={`How were the ${skill} questions?`} options={RATINGS}
              value={ratings[skill] ?? null} missing={showMissing && !ratings[skill]}
              onChange={(value) => setRatings((current) => ({ ...current, [skill]: value }))} />
          ))}

          {form.askPreference && (
            <Choice legend="Which did you like more?" options={PREFERENCES} value={preference} onChange={setPreference}
              missing={showMissing && preference === null} />
          )}
        </div>

        <footer className="feedback-footer">
          {error && <p className="feedback-error" role="alert">{error}</p>}
          {!complete && (
            <p className={`feedback-hint${showMissing ? ' feedback-hint--missing' : ''}`} role={showMissing ? 'alert' : undefined}>
              {showMissing ? 'Please answer the questions marked in red.' : 'Answer every question to carry on.'}
            </p>
          )}
          {/* Not `disabled`: a tap while answers are missing shows which ones. */}
          <button type="button" className={`feedback-done${complete ? '' : ' is-locked'}`} onClick={() => void submit()}
            aria-disabled={!complete} disabled={isBusy}>
            {error ? 'Try again' : 'Done'}
            {isBusy ? <Loader2 size={18} className="icon-spin" aria-hidden="true" /> : <ArrowRight size={18} aria-hidden="true" />}
          </button>
        </footer>
      </section>
    </main>
  );
}
