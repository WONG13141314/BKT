// ============================================
// Game Constants — All tunable values in one place
// Currency: RM (Malaysian Ringgit)
// Scope: four arithmetic skills
// ============================================

// ---- Board ----

export const TOTAL_TILES = 20;
export const MAX_PLAYERS = 4;
export const TILES_PER_SIDE = 5; // 5 tiles per side including corners

// ---- Economy (all RM) ----

// Tuned with 4,000 simulated games per setting (bots that also build houses):
// RM800/RM150 left cash only rising, with no game ever going below RM100.
// RM700/RM100 with property rents x1.5 makes purchases a real choice while
// bankruptcy, which would stop a learner's questions, stays below 1%.
export const STARTING_MONEY = 700;
export const GO_SALARY = 100;
export const TAX_AMOUNT = 50;
export const LUXURY_TAX_AMOUNT = 75;
export const BAIL_COST = 50;
export const LEVEL_UP_COST_RATIO = 0.50; // 50% of property price
export const MONOPOLY_RENT_MULTIPLIER = 2; // 2× base rent when owning full set

// ---- Math Rewards ----

export const SMART_BUY_DISCOUNT = 0.20;        // Banker Offer: 20% off property price
export const DISCOUNT_TOKEN_RATE = 0.30;       // Discount card: 30% off the listed price; never stacks

// ---- Math Duel ----
// Landing on an owned property disputes it with the owner. Both answer at once.
// The challenger's stake is the rent; the owner's reward comes from the bank, so
// winning a duel never takes extra money from the other child.

export const LANDLORD_BONUS = 15;              // Bank pays the owner for a correct defence
export const DUEL_DRAW_RENT_RATIO = 0.50;      // Both correct → challenger pays half

// ---- Speed Duel (every new game; the rule above is kept for games saved before it) ----
//
// Speed is measured against each player's own usual time, not the other
// player's: the self-referenced scoring of Maris & van der Maas (2012), made
// personal so a quick and a slower pupil have the same chance.
export const SPEED_COIN_MAX = 30;              // Most speed coins one answer can win or lose
export const SPEED_USUAL_SHARE = 0.4;          // Free play's starting "usual time": 40% of the time limit
export const SPEED_PRIOR_WEIGHT = 3;           // How many answers a starting point from real data is worth
export const SPEED_PRIOR_WEIGHT_GUESS = 1;     // ...and the 40% guess, for a brand-new free-play player
export const SPEED_HISTORY_MIN = 3;            // Past answers needed before free play starts from them

// ---- Pacing ----

export const MAX_ROUNDS = 12;                  // 12 turns per player
export const CLOCK_CAP_MINUTES = 18;           // Wall-clock soft cap

// ---- Jail ----

export const MAX_JAIL_TURNS = 2; // Auto-release after 2 turns (not 3)

// ---- Challenge Cards ----

export const TOTAL_CARDS = 12;
export const LUCK_CARDS_COUNT = 7;
export const MATH_CARDS_COUNT = 5;

/** Provisional reasoning windows for ages 10–12; calibrate with pupil pilot data. */
export const QUESTION_TIME_LIMITS: Record<1 | 2 | 3, number> = {
  1: 30,
  2: 45,
  3: 60,
};

/**
 * Network allowance after a question's visible expiry. The browser disables
 * answers at expiry, so an answer arriving within this window was chosen in
 * time and only delayed in transit (e.g. school wifi). It is not extra
 * thinking time, and the recorded `timeMs` remains the true elapsed time.
 */
export const ANSWER_NETWORK_GRACE_MS = 2_000;

/**
 * "Help me start" cues each learner may use per match. Hints keep full game
 * rewards, so struggling learners are never penalised for asking, but an
 * assisted answer is not BKT evidence; the cap keeps most answers independent.
 */
export const MAX_HINTS_PER_MATCH = 3;

/** Recorded with each attempt so timing changes remain distinguishable. */
export const QUESTION_TIMING_POLICY_VERSION = 'reasoning-30-45-60-v1';

// ---- Question Timing ----

export const TIME_LIMIT_EASY = QUESTION_TIME_LIMITS[1];
export const TIME_LIMIT_MEDIUM = QUESTION_TIME_LIMITS[2];
export const TIME_LIMIT_HARD = QUESTION_TIME_LIMITS[3];

// ---- Lucky Break Rewards ----

export const LUCKY_BREAK_CASH_OPTIONS = [30, 50] as const; // RM amounts
export const LUCKY_BREAK_TOKEN_CHANCE = 0.33; // 1 in 3 chance of free Level Up token

/**
 * A player holds at most one Level Up token, Rent Shield and discount card. A
 * second one used to vanish without a word; the bank now pays this instead.
 */
export const DUPLICATE_TOKEN_CASH = 30;

// ---- Scoring ----
// Winner = highest net worth (cash + property values + level-up bonuses)
// No mastery multiplier in game score

// ---- Skill Nodes ----

export const SKILL_NAMES = [
  'Addition',
  'Subtraction',
  'Multiplication',
  'Division',
] as const;

export type SkillName = typeof SKILL_NAMES[number];

/** Every primary-math skill participates in live play. */
export const ACTIVE_SKILL_NAMES = SKILL_NAMES;

// ---- Currency Formatting ----

export function formatRM(amount: number): string {
  return `RM${amount}`;
}

// ---- Aggregate Export ----

export const GAME_CONSTANTS = {
  TOTAL_TILES,
  MAX_PLAYERS,
  STARTING_MONEY,
  GO_SALARY,
  TAX_AMOUNT,
  LUXURY_TAX_AMOUNT,
  BAIL_COST,
  LEVEL_UP_COST_RATIO,
  MONOPOLY_RENT_MULTIPLIER,
  SMART_BUY_DISCOUNT,
  LANDLORD_BONUS,
  MAX_ROUNDS,
  CLOCK_CAP_MINUTES,
  MAX_JAIL_TURNS,
  TOTAL_CARDS,
  LUCK_CARDS_COUNT,
  MATH_CARDS_COUNT,
  TIME_LIMIT_EASY,
  TIME_LIMIT_MEDIUM,
  TIME_LIMIT_HARD,
  QUESTION_TIME_LIMITS,
  QUESTION_TIMING_POLICY_VERSION,
} as const;
