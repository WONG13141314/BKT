import { Check, X } from 'lucide-react';

/**
 * The four answer choices: plain white cards with a black edge. Once the
 * answer is known, the right one is ticked and a wrong pick is crossed.
 */
export function AnswerNotes({ options, kind, selected, revealed, locked, onSelect }: {
  options: string[];
  /** Kept as the class names the rest of the game (and its tests) look for. */
  kind: 'column' | 'division';
  selected: number | null;
  /** The right answer, once the server has graded the attempt. */
  revealed?: string | null;
  locked: boolean;
  onSelect: (index: number) => void;
}) {
  return (
    <div className={`${kind}-options answer-notes`}>
      {options.map((option, index) => {
        const isRight = !!revealed && option === revealed;
        const isWrongPick = !!revealed && selected === index && !isRight;
        return (
          <button
            key={index}
            type="button"
            className={[
              `${kind}-option`, 'answer-note',
              selected === index ? 'selected' : '', locked ? 'disabled' : '',
              isRight ? 'answer-note--right' : '', isWrongPick ? 'answer-note--wrong' : '',
            ].filter(Boolean).join(' ')}
            onClick={() => onSelect(index)}
            disabled={locked}
          >
            <span className="answer-note__value">{option}</span>
            {isRight && <Check className="answer-note__mark" size={18} strokeWidth={3.5} aria-label="right answer" />}
            {isWrongPick && <X className="answer-note__mark" size={18} strokeWidth={3.5} aria-label="your answer" />}
          </button>
        );
      })}
    </div>
  );
}
