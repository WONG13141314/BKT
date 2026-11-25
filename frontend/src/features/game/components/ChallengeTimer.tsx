import { useEffect, useState } from 'react';
import './ChallengeTimer.css';

interface Props {
  /** Unix ms deadline, issued by the server. */
  expiresAt: number;
  totalSeconds: number;
  /** Stop counting once the player has committed to an answer. */
  paused?: boolean;
}

/**
 * Counts down to the server's deadline. Purely informational — the server runs
 * its own timer and auto-submits, so a stopped or throttled tab cannot buy the
 * player extra time.
 */
export function ChallengeTimer({ expiresAt, totalSeconds, paused }: Props) {
  const [clock, setClock] = useState(() => ({
    expiresAt,
    remainingMs: Math.max(0, expiresAt - Date.now()),
  }));
  // A new issued deadline renders immediately, before the effect's first tick.
  const remainingMs = clock.expiresAt === expiresAt
    ? clock.remainingMs : Math.max(0, expiresAt - Date.now());

  useEffect(() => {
    const tick = () => setClock({ expiresAt, remainingMs: Math.max(0, expiresAt - Date.now()) });
    tick();
    if (paused) return;

    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [expiresAt, paused]);

  const seconds = Math.ceil(remainingMs / 1000);
  const fraction = totalSeconds > 0 ? remainingMs / (totalSeconds * 1000) : 0;
  const urgency = fraction <= 0.25 ? 'critical' : fraction <= 0.5 ? 'low' : 'normal';

  return (
    <div className={`challenge-timer ${seconds <= 5 ? 'challenge-timer--critical' : ''}`} role="timer" aria-live="off">
      <strong className="challenge-timer__seconds">{formatTime(seconds)}</strong>
      <div className="challenge-timer__track">
        <div
          className={`challenge-timer__fill challenge-timer__fill--${urgency}`}
          style={{ width: `${Math.min(100, Math.max(0, fraction * 100))}%` }}
        />
      </div>
    </div>
  );
}

/** "45 seconds" for a short answer time; minutes and seconds ("2:05 left") for a long one. */
function formatTime(seconds: number): string {
  if (seconds < 100) return `${seconds} seconds`;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} left`;
}
