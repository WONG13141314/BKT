import confetti, { type Shape } from 'canvas-confetti';

/** The board's own colours, plus white paper, so the confetti belongs to the game. */
const COLOURS = ['#ef3e4d', '#ffbd19', '#2e8b57', '#4a90d9', '#f28c28', '#8b5cf6', '#ffffff'];
const GOLD = ['#ffbd19', '#ffd35c', '#e0a100'];

/** Above the question card (z-index 100), below the toasts (200). */
const Z_INDEX = 150;

let star: Shape | null = null;
function starShape(): Shape | null {
  if (star) return star;
  try {
    star = confetti.shapeFromPath({ path: 'M0,-10 L2.9,-4 L9.5,-3.1 L4.7,1.5 L5.9,8.1 L0,5 L-5.9,8.1 L-4.7,1.5 L-9.5,-3.1 L-2.9,-4 Z' });
  } catch {
    star = null;
  }
  return star;
}

/** Nothing to draw on in tests, and a lighter shower on a computer without a graphics chip. */
function canCelebrate(): boolean {
  if (typeof window === 'undefined' || /jsdom/i.test(navigator.userAgent)) return false;
  return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function share(): number {
  return document.documentElement.classList.contains('flat-graphics') ? 0.45 : 1;
}

/**
 * Real paper confetti for a right answer: two party poppers fire up from the
 * sides of the card, then a handful of gold stars and coins burst from the
 * stamp and tumble down. A streak of three or more gets a second, bigger round.
 */
/** Clear any confetti still falling, so a "Not quite" never shows the last right answer's party. */
export function clearCelebration(): void {
  confetti.reset();
}

export function celebrateCorrect(from: Element | null, streak = 0): void {
  if (!canCelebrate()) return;
  const box = from?.closest('.challenge-dialog, .duel-card-modal, .training-card')?.getBoundingClientRect()
    ?? from?.getBoundingClientRect();
  const width = window.innerWidth || 1;
  const height = window.innerHeight || 1;
  const stamp = from?.getBoundingClientRect();
  const y = stamp ? (stamp.top + stamp.height / 2) / height : 0.5;
  const left = box ? box.left / width : 0.3;
  const right = box ? box.right / width : 0.7;
  const centre = stamp ? (stamp.left + stamp.width / 2) / width : 0.5;
  const amount = share();
  const base = { colors: COLOURS, zIndex: Z_INDEX, disableForReducedMotion: true, scalar: 1.05 };

  const poppers = (count: number) => {
    void confetti({ ...base, particleCount: Math.round(count * amount), angle: 62, spread: 55, startVelocity: 48, origin: { x: left, y } });
    void confetti({ ...base, particleCount: Math.round(count * amount), angle: 118, spread: 55, startVelocity: 48, origin: { x: right, y } });
  };
  poppers(70);

  const sparkle = starShape();
  window.setTimeout(() => {
    void confetti({
      ...base,
      colors: GOLD,
      shapes: sparkle ? [sparkle, 'circle'] : ['circle'],
      particleCount: Math.round(26 * amount),
      spread: 360,
      startVelocity: 22,
      gravity: 0.7,
      ticks: 160,
      scalar: 1.3,
      origin: { x: centre, y },
    });
  }, 180);

  if (streak >= 3) window.setTimeout(() => poppers(110), 520);
}

/** A Math Duel won: the poppers fire from the winner's side of the card. */
export function celebrateDuelWin(from: Element | null, side: 'left' | 'right'): void {
  if (!canCelebrate()) return;
  const box = from?.getBoundingClientRect();
  const width = window.innerWidth || 1;
  const height = window.innerHeight || 1;
  const x = box ? (side === 'left' ? box.left + box.width * 0.25 : box.left + box.width * 0.75) / width : 0.5;
  const y = box ? (box.top + box.height / 2) / height : 0.4;
  const amount = share();
  const sparkle = starShape();
  void confetti({ colors: COLOURS, zIndex: Z_INDEX, disableForReducedMotion: true, particleCount: Math.round(90 * amount), spread: 80, startVelocity: 42, origin: { x, y } });
  window.setTimeout(() => void confetti({
    colors: GOLD, zIndex: Z_INDEX, disableForReducedMotion: true, shapes: sparkle ? [sparkle, 'circle'] : ['circle'],
    particleCount: Math.round(30 * amount), spread: 360, startVelocity: 20, gravity: 0.7, ticks: 160, scalar: 1.3, origin: { x, y },
  }), 200);
}
