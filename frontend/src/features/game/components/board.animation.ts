// Keep the server's 12-second movement fallback longer than a complete visual roll.
export const DICE_ROLL_LIMIT_MS = 4500;
// A readable hop per space; a full 12-space walk still ends well inside the server fallback.
export const TOKEN_STEP_MS = 340;
/** A Challenge Card can send a token back this far; it walks back rather than jumping. */
export const MAX_BACKWARD_WALK = 3;
export const TOKEN_HOP_SECONDS = .26;
// Pause on "Ke Penjara" before the token jumps to Penjara (well under the bot's 800 ms END_TURN delay).
export const JAIL_TRANSFER_HOLD_MS = 450;
// A 3D scene that loads quickly replaces an empty placeholder instead of flashing the 2D fallback first.
export const SCENE_FALLBACK_DELAY_MS = 1500;
// The table stays hidden until the 3D dice and tokens have drawn, at most this long.
export const BOARD_REVEAL_LIMIT_MS = 6000;

// ---- Shared by the 3D table and the flat board, so both play at one pace ----

// Card moves and jail transfers arc straight across instead of hopping space by space.
export const TOKEN_JUMP_SECONDS = .55;
export const TOKEN_HOP_HEIGHT = .45;
export const TOKEN_JUMP_HEIGHT = 1.6;
// A small hello hop marks the start of a player's turn.
export const TURN_HOP = { seconds: .34, height: .25 } as const;
export const LANDING_SQUASH_MS = 160;
// How far, in board units, the landed or chosen space rises.
export const SPACE_LIFT = .16;
export const STEP_FLASH_SECONDS = .52;
// A Math Duel is a little fight. The owner's piece jumps across to the landed
// space; the two pieces wind up, charge and crash together, are knocked back,
// then leap and slam together harder; then the duel card is dealt. It plays
// before this screen reports the move finished, and the server starts the
// duel's clock only after that, so it never takes time from the answer. The
// move, dice and fight together stay well inside the server's 12-second fallback.
export const DUEL_CLASH = {
  /** From arriving to the first wind-up: the owner's piece jumps across. */
  bumpAfterMs: 650,
  /** The fight itself, from the first wind-up until both stand still. */
  fightMs: 1500,
  /** When the pieces crash together, from the wind-up; the second hit is harder. */
  hits: [330, 860],
  /** Arrival to reporting the move finished: the fight, and a breath after it. */
  totalMs: 2550,
  /** How much of the gap a full charge covers (0.5 would meet exactly in the middle). */
  reach: 0.42,
} as const;

// [ms, lunge (-1 back ... 1 at the other piece), lift, squash]
const FIGHT_KEYS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 0, 1],
  [200, -0.3, 0, 0.8], // wind up: lean back, crouch
  [330, 1, 0.1, 1.12], // charge: the first hit
  [430, -0.25, 0.3, 1], // knocked back, off its feet
  [560, -0.5, 0, 0.84], // lands, and crouches again
  [700, -0.55, 0.05, 0.78],
  [790, 0.55, 0.62, 1.15], // leaps at the other piece...
  [860, 1.05, 0.22, 1.18], // ...and slams into it: the second hit
  [990, -0.4, 0.45, 1],
  [1130, -0.6, 0, 0.82], // knocked right back
  [1300, -0.15, 0.06, 1.04],
  [1500, 0, 0, 1], // stands its ground, facing the other piece
];

/** The fight as keyframes (offset 0–1), for the flat board's animations. */
export function duelFightKeyframes(): Array<{ offset: number; lunge: number; lift: number; squash: number; lean: number }> {
  return FIGHT_KEYS.map(([ms, lunge, lift, squash]) => ({
    offset: ms / DUEL_CLASH.fightMs, lunge, lift, squash, lean: lunge >= 0 ? lunge * 0.22 : lunge * 0.55,
  }));
}

/**
 * Where a duelling piece is in the fight, `ms` after its wind-up began. Both
 * boards draw the same fight from this, so the hits land at the same moment.
 */
export function duelFightFrame(ms: number): { lunge: number; lift: number; squash: number; lean: number } {
  if (!(ms > 0) || ms >= DUEL_CLASH.fightMs) return { lunge: 0, lift: 0, squash: 1, lean: 0 };
  let i = 1;
  while (i < FIGHT_KEYS.length - 1 && FIGHT_KEYS[i][0] < ms) i++;
  const [t0, l0, h0, s0] = FIGHT_KEYS[i - 1];
  const [t1, l1, h1, s1] = FIGHT_KEYS[i];
  const k = smoothstep((ms - t0) / (t1 - t0));
  const lunge = l0 + (l1 - l0) * k;
  // Leaning into a charge, thrown back by a hit.
  return { lunge, lift: h0 + (h1 - h0) * k, squash: s0 + (s1 - s0) * k, lean: lunge >= 0 ? lunge * 0.22 : lunge * 0.55 };
}

// A Challenge Card comes off the deck, turns over, then comes up to the viewer.
export const CARD_DRAW_SECONDS = { lift: .35, flip: .5, present: .6 } as const;
/** How much of the screen the presented card fills, and how far above centre it sits. */
export const CARD_PRESENT = { height: .5, width: .8, raise: .01 } as const;

function smoothstep(t: number): number {
  const s = Math.min(1, Math.max(0, t));
  return s * s * (3 - 2 * s);
}

/** A hop at progress `t` (0–1): how far along it is, how high, and how stretched. */
export function hopFrame(t: number, height: number) {
  const arc = Math.sin(Math.PI * Math.min(1, Math.max(0, t)));
  return { along: smoothstep(t), lift: arc * height, stretch: 1 + .07 * arc };
}

/** The brief squash after touching down, `sinceMs` after landing (1 when over). */
export function landingSquash(sinceMs: number): number {
  const s = sinceMs / LANDING_SQUASH_MS;
  return s >= 0 && s < 1 ? 1 - .09 * Math.sin(Math.PI * s) : 1;
}

/** The card-draw timeline `seconds` after the draw starts, each part 0–1. */
export function cardDrawFrame(seconds: number) {
  const { lift, flip, present } = CARD_DRAW_SECONDS;
  const span = (from: number, to: number) => smoothstep((seconds - from) / (to - from));
  return {
    lift: span(0, lift),
    over: span(lift * .6, lift + flip),
    present: span(lift + flip, lift + flip + present),
    done: seconds >= lift + flip + present,
  };
}

/**
 * One step of a critically damped spring: the fastest approach to `goal`
 * without overshoot, keeping velocity across changes of goal so a camera
 * never jerks when the moment changes.
 */
export function springStep(value: number, velocity: number, goal: number, stiffness: number, dt: number): [number, number] {
  const decay = Math.exp(-stiffness * dt);
  const offset = value - goal;
  const carry = (velocity + stiffness * offset) * dt;
  return [goal + (offset + carry) * decay, (velocity - stiffness * carry) * decay];
}

/** How quickly the camera settles into each moment (higher is faster), on both boards. */
export const CAMERA_STIFFNESS = { follow: 7.5, landing: 8.5, dice: 4, overview: 2.7, deck: 4.5 } as const;
