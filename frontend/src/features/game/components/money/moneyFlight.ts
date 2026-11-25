import { formatRM } from '../../types/game.types';
import './MoneyFlight.css';

/**
 * Money you can see move. Banknotes and coins fly in an arc from whoever pays
 * to whoever is paid, so a child sees where the money went without reading.
 * Everything is drawn in one fixed layer above the table and the cards, with
 * the browser's own animation engine: nothing is redrawn once a flight lands.
 */

export interface MoneyPoint { x: number; y: number }

/** How long a piece takes to fly, and how far apart pieces leave. */
export const MONEY_FLIGHT = { flyMs: 760, staggerMs: 75 } as const;

/** Monopoly-money colours by note value. */
const NOTE_COLOURS: Array<[number, string]> = [[500, '#f6a04d'], [100, '#f3e6b4'], [50, '#9cc8f0'], [20, '#a8dba0'], [10, '#fff08a']];

let layer: HTMLDivElement | null = null;

/** Nothing to draw on in tests or without an animation engine. */
export function canAnimateMoney(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined'
    && !/jsdom/i.test(navigator.userAgent) && typeof document.body?.animate === 'function';
}

function moneyLayer(): HTMLDivElement {
  if (layer && layer.isConnected) return layer;
  layer = document.createElement('div');
  layer.className = 'money-layer';
  layer.setAttribute('aria-hidden', 'true');
  document.body.appendChild(layer);
  return layer;
}

/** The middle of an element on screen, or null if it is not shown. */
export function centreOf(element: Element | null | undefined): MoneyPoint | null {
  const box = element?.getBoundingClientRect();
  if (!box || box.width === 0 || box.height === 0) return null;
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

type Piece = { kind: 'note'; value: number } | { kind: 'coin' };

/** A few notes for the hundreds, coins for the rest: never fewer than three pieces, never a blizzard. */
function piecesFor(amount: number): Piece[] {
  const pieces: Piece[] = [];
  let left = Math.max(0, Math.round(amount));
  for (const [value] of NOTE_COLOURS) {
    while (left >= value && pieces.length < 5 && value >= 50) { pieces.push({ kind: 'note', value }); left -= value; }
  }
  const coins = Math.min(6, Math.max(pieces.length ? 0 : 3, Math.ceil(left / 10)));
  for (let i = 0; i < coins; i++) pieces.push({ kind: 'coin' });
  while (pieces.length < 3) pieces.push({ kind: 'coin' });
  return pieces;
}

function noteColour(value: number): string {
  return NOTE_COLOURS.find(([note]) => note === value)?.[1] ?? '#f3e6b4';
}

function makePiece(piece: Piece, small: boolean): HTMLElement {
  const element = document.createElement('div');
  if (piece.kind === 'note') {
    element.className = `money-note${small ? ' money-note--small' : ''}`;
    element.style.setProperty('--note', noteColour(piece.value));
    element.innerHTML = `<span class="money-note__value">${piece.value}</span>`;
  } else {
    element.className = `money-coin${small ? ' money-coin--small' : ''}`;
    element.innerHTML = '<span class="money-coin__face">RM</span>';
  }
  return element;
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/**
 * Fly `amount` from one point to another. Returns when the last piece lands
 * (ms from now). `onLand` is called as each piece arrives, for its clink.
 */
export function flyMoney(from: MoneyPoint, to: MoneyPoint, amount: number, options: {
  delay?: number;
  small?: boolean;
  onLand?: (index: number) => void;
} = {}): number {
  if (!canAnimateMoney()) return 0;
  const host = moneyLayer();
  const { delay = 0, small = false, onLand } = options;
  const pieces = piecesFor(amount);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  // The arc bulges towards the middle of the screen, so money between two
  // neighbouring panels swings out over the table rather than hopping.
  const lift = small ? Math.min(70, 40 + distance * 0.3) : Math.min(220, Math.max(110, distance * 0.4));
  let nx = -dy / (distance || 1);
  let ny = dx / (distance || 1);
  const midX = from.x + dx / 2;
  const midY = from.y + dy / 2;
  const toCentre = (window.innerWidth / 2 - midX) * nx + (window.innerHeight / 2 - midY) * ny;
  // Side by side: over the top, or below if they sit along the top of the screen.
  if (small || Math.abs(dy) < Math.abs(dx) * 0.6) { nx = 0; ny = !small && midY < window.innerHeight * 0.3 ? 1 : -1; }
  else if (toCentre < 0) { nx = -nx; ny = -ny; }
  const flyMs = small ? 620 : MONEY_FLIGHT.flyMs;
  let last = 0;

  pieces.forEach((piece, index) => {
    const element = makePiece(piece, small);
    host.appendChild(element);
    // Each piece takes a slightly different path, so they fan out and gather again.
    const spread = ((index % 2 ? 1 : -1) * Math.ceil(index / 2) * (small ? 8 : 18));
    const bend = lift + (index % 3) * 14;
    const control = nx === 0
      ? { x: midX + spread, y: ny < 0 ? Math.min(from.y, to.y) - bend : Math.max(from.y, to.y) + bend }
      : { x: midX + nx * bend, y: midY + ny * bend + spread };
    const tilt = piece.kind === 'note' ? (index % 2 ? 14 : -12) : 0;
    const steps = 16;
    const keyframes: Keyframe[] = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const e = easeInOut(t);
      const x = (1 - e) * (1 - e) * from.x + 2 * (1 - e) * e * control.x + e * e * to.x;
      const y = (1 - e) * (1 - e) * from.y + 2 * (1 - e) * e * control.y + e * e * to.y;
      const scale = 0.55 + Math.sin(t * Math.PI) * 0.6 + t * 0.25;
      const turn = piece.kind === 'note' ? tilt + Math.sin(t * Math.PI * 3) * 22 : 0;
      keyframes.push({
        transform: `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${turn}deg) scale(${scale})`,
        opacity: t < 0.08 ? t / 0.08 : t > 0.94 ? (1 - t) / 0.06 : 1,
      });
    }
    const start = delay + index * (small ? 60 : MONEY_FLIGHT.staggerMs);
    const flight = element.animate(keyframes, { duration: flyMs, delay: start, easing: 'linear', fill: 'both' });
    last = Math.max(last, start + flyMs);
    flight.onfinish = () => {
      element.remove();
      onLand?.(index);
    };
  });
  return last;
}

/** Beside a balance on screen: where its "+RM60" tag goes, clear of the number. */
export function besideOf(element: Element | null | undefined): MoneyPoint | null {
  const box = element?.getBoundingClientRect();
  if (!box || box.width === 0 || box.height === 0) return null;
  // A phone lists the players along the top, so the tag goes underneath.
  if (window.innerWidth < 600) return { x: box.left + box.width / 2, y: box.bottom + 16 };
  return { x: box.right + 38, y: box.top + box.height / 2 };
}

/** A "+RM60" or "−RM60" that rises from a balance and fades. */
export function floatTag(at: MoneyPoint, amount: number, options: { delay?: number; small?: boolean } = {}): void {
  if (!canAnimateMoney() || amount === 0) return;
  const element = document.createElement('div');
  const gain = amount > 0;
  element.className = `money-tag money-tag--${gain ? 'gain' : 'loss'}${options.small ? ' money-tag--small' : ''}`;
  element.textContent = `${gain ? '+' : '−'}${formatRM(Math.abs(amount))}`;
  moneyLayer().appendChild(element);
  const base = `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)`;
  const rise = gain ? -34 : 30;
  const tag = element.animate([
    { transform: `${base} translateY(0) scale(0.6)`, opacity: 0 },
    { transform: `${base} translateY(${rise * 0.35}px) scale(1.15)`, opacity: 1, offset: 0.18 },
    { transform: `${base} translateY(${rise * 0.6}px) scale(1)`, opacity: 1, offset: 0.7 },
    { transform: `${base} translateY(${rise}px) scale(1)`, opacity: 0 },
  ], { duration: 1500, delay: options.delay ?? 0, easing: 'ease-out', fill: 'both' });
  tag.onfinish = () => element.remove();
}

/** The bank's badge where money comes from or goes to the bank. */
export function showBank(at: MoneyPoint, durationMs: number): void {
  if (!canAnimateMoney()) return;
  const element = document.createElement('div');
  element.className = 'money-bank';
  element.innerHTML = '<svg class="money-bank__icon" viewBox="0 0 24 24" aria-hidden="true">'
    + '<path d="M2.5 9 12 3.5 21.5 9Z"/><rect x="5" y="10.5" width="2.4" height="7"/><rect x="10.8" y="10.5" width="2.4" height="7"/>'
    + '<rect x="16.6" y="10.5" width="2.4" height="7"/><rect x="3" y="18.5" width="18" height="2.5"/></svg>'
    + '<span class="money-bank__label">Bank</span>';
  moneyLayer().appendChild(element);
  const base = `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)`;
  const badge = element.animate([
    { transform: `${base} scale(0.4)`, opacity: 0 },
    { transform: `${base} scale(1.08)`, opacity: 1, offset: 0.12 },
    { transform: `${base} scale(1)`, opacity: 1, offset: 0.2 },
    { transform: `${base} scale(1)`, opacity: 1, offset: 0.85 },
    { transform: `${base} scale(0.6)`, opacity: 0 },
  ], { duration: Math.max(1100, durationMs + 400), easing: 'ease-out', fill: 'both' });
  badge.onfinish = () => element.remove();
}
