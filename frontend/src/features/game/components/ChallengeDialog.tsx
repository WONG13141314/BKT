import { ReactNode, useId, useRef, type CSSProperties } from 'react';
import { useDialogFocus } from '../../../shared/hooks/useDialogFocus';
import './ChallengeDialog.css';

interface ChallengeDialogProps {
  title: string;
  /** The small line above the title, like the property's name on a title deed. */
  kicker?: string;
  /** A property's colour: the card then wears that colour band, as its title deed does. */
  band?: string | null;
  /** One line under the title: what a right answer is worth. */
  stake?: string;
  children: ReactNode;
  feedback?: string | null;
  onSafeClose?: () => void;
}

/** Black or white lettering, whichever reads better on a colour band. */
export function bandInk(colour: string): string {
  const hex = colour.replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(hex)) return '#111';
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#111' : '#fff';
}

/**
 * A question, dealt onto the table as a card in the style of the game's
 * property cards: white, with a thin printed frame, an upright shape, and a
 * colour band only when the question is about a property.
 */
export function ChallengeDialog({ title, kicker, band = null, stake, children, feedback, onSafeClose }: ChallengeDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  useDialogFocus(true, dialogRef, onSafeClose);
  const colours = band ? { '--band': band, '--band-ink': bandInk(band) } as CSSProperties : undefined;

  return (
    <div className="challenge-dialog-overlay">
      <section
        ref={dialogRef}
        className={`challenge-dialog${band ? ' challenge-dialog--deed' : ''}`}
        style={colours}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="challenge-dialog__header">
          {kicker && <span className="challenge-dialog__kicker">{kicker}</span>}
          <h2 id={titleId}>{title}</h2>
        </header>
        {stake && <p className="challenge-dialog__stake">{stake}</p>}
        <div className="challenge-dialog__body">{children}</div>
        {feedback && <div role="status" className="challenge-dialog__feedback">{feedback}</div>}
      </section>
    </div>
  );
}
