// ============================================
// Game Engine Types — Mathopoly
// 20-tile board, 4 arithmetic skills, RM currency
// ============================================

import { SKILL_NAMES, type SkillName } from './game.constants';
import type { PlayerToken } from './game.tokens';
import type { GameEndReason, StudySettings } from '../study/study';
import type { LadderState, Level } from '../../bkt/ladder';

// Re-export for convenience
export { SKILL_NAMES, type SkillName };

// ---- Board & Tiles ----

export type TileType =
  | 'GO'
  | 'PROPERTY'
  | 'CHALLENGE_CARD'
  | 'TAX'
  | 'LUCKY_BREAK'
  | 'REST'
  | 'JAIL'
  | 'GO_TO_JAIL';

export interface TileConfig {
  index: number;
  type: TileType;
  name: string;
  colorGroup: string | null;   // e.g. 'blue', 'orange', null for non-properties
  skillTheme: SkillName | null; // Which skill this property tests
  price: number;                // Purchase price in RM (0 for non-properties)
  baseRent: number;             // Base rent in RM (0 for non-properties)
  leveledRent: number;          // Rent after Level Up (0 for non-properties)
  buildCost: number;            // Single house cost, server-authoritative
}

export interface PropertyState {
  tileIndex: number;
  ownerId: string | null;       // Player id
  isLeveledUp: boolean;         // Single level-up replaces houses/hotels
}

// ---- Color Groups ----

/**
 * A colour set, for monopoly bonuses only. It deliberately carries no skill
 * theme: sets are pairs of adjacent tiles, and with 10 property tiles across 4
 * skills a set cannot always hold one skill. Each tile's own `skillTheme` is
 * the single source of truth.
 */
export interface ColorGroup {
  name: string;
  color: string;                // CSS hex color
  tileIndices: number[];        // Which tile indices belong to this group
}

// ---- Players ----

export interface PlayerState {
  id: string;
  playerId: string;
  /** Shown on screen. For a study participant this is typed by the pupil and never saved. */
  name: string;
  /** Study participants only (P001…). The database stores this in place of the name. */
  participantCode?: string;
  position: number;             // Tile index (0–19)
  money: number;                // In RM
  color: string;                // CSS color
  tokenType: PlayerToken;
  properties: number[];         // Tile indices owned
  isInJail: boolean;
  jailTurns: number;            // 0–2
  isBankrupt: boolean;
  streak: number;               // Consecutive correct answers
  totalCorrect: number;
  totalQuestions: number;
  hasLevelUpToken: boolean;     // Free token from Lucky Break / challenge card
  hasRentShield: boolean;       // Skip next rent payment (from challenge card)
  hasDiscountToken: boolean;    // 30% off next purchase (from challenge card)
  masteryStates: Record<string, number>; // skillName → pMastery [0.01, 0.99]
  /**
   * skillName → observations, carried over from previous sessions. Difficulty
   * selection uses this so a high P(L) built on one lucky answer cannot unlock
   * the hardest tier.
   */
  skillAttempts: Record<string, number>;
  /**
   * `skillAttempts` as this match began, so the Learning Report can count what
   * was practised in this game only. Absent in snapshots saved before it existed.
   */
  skillAttemptsAtStart?: Record<string, number>;
  consecutiveFailures: Record<string, number>; // skillName → consecutive wrong count
  /** Last eight learning tasks issued to this player; server-only. */
  recentQuestionFingerprints: string[];
  /** Recent skill exposure for this player's question selection; server-only. */
  recentIssuedSkills: SkillName[];
  /** Every skill this player was asked in this match, however it was answered. */
  skillsAsked?: SkillName[];
  /** Last question tier for each skill, used to avoid skipping a tier. */
  lastQuestionDifficulty: Partial<Record<SkillName, 1 | 2 | 3>>;
  /**
   * Ladder BKT (bkt/ladder.ts): each skill's digit level and the estimates kept
   * for its other levels. `masteryStates` and `skillAttempts` hold the current
   * level's. Absent for a player on the original three tiers.
   */
  ladder?: LadderState;

  // Bot-specific
  isBot: boolean;
  botDifficulty?: 'easy' | 'medium' | 'hard';
  /**
   * A shadow bot in a single-player study game: it copies one real group-mate.
   * It starts from that classmate's training snapshot, answers correctly with
   * the probability the model predicts for them, and takes answer times drawn
   * from their training round. Its snapshot stays fixed for the whole game.
   * Server-only; never sent to a browser.
   */
  shadow?: ShadowOf;
  /**
   * A human seat whose learner has been away past the reconnect grace. A bot
   * plays it so the table keeps moving; its answers are never the learner's
   * evidence. Cleared as soon as the learner reconnects.
   */
  autopilot?: boolean;
  /** "Help me start" cues used this match; server-only so hint use stays private. */
  hintsUsed?: number;
  /**
   * Speed Duel: how this player's answer times compare with their starting
   * usual time (sum of log ratios, and how many answers). Learnt from their own
   * unhinted, in-time answers.
   */
  speedLogSum?: number;
  speedAnswers?: number;
  /** Study games: where this player's usual time starts (see engine/speed.ts). Absent in free play. */
  speedBase?: SpeedBase;
  /** Pupils only: how long they have waited for others this match. Server-only. */
  waiting?: WaitingClock;
}

/** One pupil's waiting clock (see `engine/waiting.ts`). */
export interface WaitingClock {
  /** Finished waits added together, in milliseconds. */
  totalMs: number;
  /** The longest finished wait, in milliseconds. */
  longestMs: number;
  /** When the current wait began; null while the pupil is active or not timed. */
  since: number | null;
}

/** Who a shadow bot copies, and how fast that classmate answered in training. */
export interface ShadowOf {
  /** The classmate's participant code (P007). */
  of: string;
  /** The classmate's training-round answer times, in milliseconds. */
  responseTimesMs: number[];
}

// ---- Turn Flow (State Machine) ----

export type TurnPhase =
  | 'ROLL_PHASE'            // Waiting for player to start their turn
  | 'MOVING'                // Token animation in progress
  | 'RESOLVE_TILE'          // Processing tile landing
  | 'BUY_DECISION'          // Player choosing to buy / smart-buy / skip
  | 'SMART_BUY_CHALLENGE'   // Answering Smart Buy question
  | 'MATH_DUEL'             // Challenger and owner answering simultaneously
  | 'CARD_DRAW'             // Challenge Card drawn, showing effect
  | 'CARD_MATH_CHALLENGE'   // Math challenge card question
  | 'JAIL_DECISION'         // Player choosing escape method
  | 'JAIL_CHALLENGE'        // Answering jail escape question
  | 'END_TURN';             // Turn wrapping up

export type ChallengeContext =
  | 'MATH_DUEL'
  | 'SMART_BUY'
  | 'CHALLENGE_CARD'
  | 'JAIL_ESCAPE'
  | 'WARMUP';               // The study's training round, before any game

// ---- Question Data Models ----

/** Column/vertical method for addition, subtraction & multiplication */
export interface ColumnQuestion {
  type: 'column';
  operation: '+' | '-' | '×';
  topNumber: number;
  bottomNumber: number;
  answer: number;
  /** Carries (+, ×) or borrows (−) the standard written method needs. */
  regroupings: number;
  hasRegrouping: boolean;
  /**
   * What the pupil supplies. The generator issues `answer` and `internal_digit`
   * only: finding a whole missing operand of this size is outside the Year 4
   * standard (KSSR 1.8 limits unknowns to two-digit addition and subtraction).
   * The two operand targets remain readable for questions issued earlier.
   */
  missingPosition: 'answer' | 'top_operand' | 'bottom_operand' | 'internal_digit';
  missingDigitPlace?: ColumnPlace;
  missingDigitRow?: 'top' | 'bottom';
}

/** Vertical Step-by-Step Long Division */
export interface LongDivisionStep {
  quotientDigit: number;
  product: number;
  subtractionResult: number;
  broughtDownDigit: number | null;
}

export type DivisionTarget =
  | 'quotient_digit'
  | 'product'
  | 'subtraction_result'
  | 'remainder';

export interface LongDivisionQuestion {
  type: 'long_division';
  divisor: number;
  dividend: number;
  quotient: number;
  remainder: number;
  steps: LongDivisionStep[];
  missingTarget: DivisionTarget;
  /** Index into `steps` of the step the player must complete. */
  missingStepIndex: number;
}

/** Every issued question is a vertical fill-in calculation. */
export type QuestionData = ColumnQuestion | LongDivisionQuestion;

// ---- Math Challenge ----

export interface MathChallenge {
  id: string;
  skillName: SkillName;
  difficulty: 1 | 2 | 3;
  /** Ladder questions only: the digit level; `difficulty` is then the tier inside it. */
  level?: Level;
  questionData: QuestionData;   // Structured data for rendering
  text: string;                 // Server-side debug/logging text — never sent to clients
  options: string[];            // Four choices for the missing calculation value
  correctIndex: number;
  context: ChallengeContext;
  timeLimit: number;            // Seconds
  startedAt: number;            // Unix ms — when the challenge was issued
  /** Semantic task identity used only for server-side repetition control. */
  fingerprint: string;
  /** Server-authoritative, first successful hint request; not sent to observers. */
  hintRequestedAt?: number;
}

// ============================================
// Client-safe payloads
//
// `MathChallenge` and `QuestionData` carry the answer. They must never reach a
// browser: not via `correctIndex`, not via `answer`/`regroupings`, not via
// `quotient`/`remainder`/`steps`, and not via `text` (which interpolates the
// operands for internal-digit questions). Everything below is the redacted
// projection the client actually receives — see `challenge.public.ts`.
// ============================================

/** One cell in a vertical layout: '' = blank, '?' = the value to supply, else a digit. */
export type DigitCell = string;

/** Year 4 works within 100 000, so a column layout is at most six places wide. */
export type ColumnPlace =
  | 'hundred_thousands'
  | 'ten_thousands'
  | 'thousands'
  | 'hundreds'
  | 'tens'
  | 'ones';

export interface PublicColumnQuestion {
  type: 'column';
  operation: '+' | '-' | '×';
  columns: ColumnPlace[];       // Left-to-right; every cell array is parallel to this
  topCells: DigitCell[];
  bottomCells: DigitCell[];
  answerCells: DigitCell[];
  /**
   * The row that is hidden as a whole, if any. A hidden answer shows one '?'
   * for each of its digits; a hidden operand (older questions) is one wide box.
   */
  hiddenRow: 'top' | 'bottom' | 'answer' | null;
}

export interface PublicDivisionStep {
  productCells: DigitCell[];    // Padded to the dividend width
  showMinus: boolean;
  lineFrom: number;             // Inclusive dividend-column span of the underline
  lineTo: number;
  /** null = the work stops here; this row is not drawn. */
  resultCells: DigitCell[] | null;
}

export interface PublicLongDivisionQuestion {
  type: 'long_division';
  divisor: number;
  dividendCells: DigitCell[];
  quotientCells: DigitCell[];
  steps: PublicDivisionStep[];
  /** null = no remainder row is drawn. */
  remainderCell: DigitCell | null;
}

export type PublicQuestionData =
  | PublicColumnQuestion
  | PublicLongDivisionQuestion;

export interface HintHighlight {
  row: 'top' | 'bottom' | 'answer' | 'quotient' | 'divisor' | 'dividend' | 'product' | 'result' | 'remainder';
  /** Zero-based index in the public row's cell array. Omit for the whole row. */
  column?: number;
  /** Zero-based index in the public division steps, after skipped leading rows. */
  stepIndex?: number;
}

export interface QuestionHint {
  content: string;
  highlights: HintHighlight[];
}

export interface PublicMathChallenge {
  id: string;
  questionData: PublicQuestionData;
  options: string[];
  context: ChallengeContext;
  timeLimit: number;            // Seconds
  expiresAt: number;            // Unix ms — client drives its countdown from this
  /** Server clock when sent, so clients can count down despite device clock skew. */
  serverNow: number;
  /** The recipient's own hints left this match; sent only to that learner. */
  hintsRemaining?: number;
  /** Available privately only after the learner has requested it. */
  hint?: QuestionHint | null;
}

// ---- Math Duel ----
//
// Landing on an owned property starts a duel with the owner. Both answer at the
// same time, each on a question selected from their own mastery and evidence.
// The property theme is a preference, and each player has their own difficulty.
// Whether this produces comparable challenge is evaluated with pupil data.
//
// The stakes are upside-only: losing a duel costs exactly the rent that would
// have been due anyway. Nothing a struggling child does can make it worse. The
// owner's reward is paid by the bank, never taken from the challenger.

export interface DuelSide {
  /** `PlayerState.id` of this duellist. */
  playerId: string;
  challenge: MathChallenge;
  selectedIndex: number | null;
  isCorrect: boolean | null;
  /** The server closed this side after its own challenge deadline elapsed. */
  timedOut?: boolean;
  timeMs: number | null;
  /** BKT transition, filled in when the duel resolves. Needed for the attempt log. */
  previousMastery: number | null;
  newMastery: number | null;
}

export type DuelOutcome = 'CHALLENGER_WINS' | 'OWNER_WINS' | 'DRAW_BOTH' | 'DRAW_NEITHER';

/** A study player's starting usual time: their training median, and a factor per tier. */
export interface SpeedBase {
  trainingMedianMs: number;
  tierFactor: Record<1 | 2 | 3, number>;
}

/** Speed Duel: each duellist's usual answer time, fixed when the duel starts. */
export interface DuelSpeed {
  challengerUsualMs: number;
  ownerUsualMs: number;
}

/** Speed Duel: how one duellist did against their own usual time. */
export interface DuelSpeedResult {
  /** Answer time ÷ usual time (below 1 is quicker than usual); null if time ran out. */
  ratio: number | null;
  /** Speed coins won (+) or lost (−), paid by or to the bank. */
  coins: number;
}

export interface DuelState {
  tileIndex: number;
  tileName: string;
  /** Rent that would be due with no duel — the most the challenger can lose. */
  rentAmount: number;
  challenger: DuelSide;
  owner: DuelSide;
  startedAt: number;
  resolution: DuelResolution | null;
  /** Present only in a Speed Duel (free play). */
  speed?: DuelSpeed;
}

export interface DuelResolution {
  outcome: DuelOutcome;
  rentPaid: number;
  landlordBonus: number;
  challengerCorrect: boolean;
  ownerCorrect: boolean;
  headline: string;
  /** Rent a challenger's Rent Shield cancelled after the duel; absent when unused. */
  shieldBlocked?: number;
  /** Speed Duel only: each side's speed and coins. */
  speed?: { challenger: DuelSpeedResult; owner: DuelSpeedResult };
  /** Speed Duel only: both were right, and speed picked the winner. */
  decidedBySpeed?: boolean;
}

/** Client-safe duel: each side's question is redacted, and only their own is sent. */
export interface PublicDuelSide {
  playerId: string;
  hasAnswered: boolean;
  /** Revealed only once the duel resolves. */
  isCorrect: boolean | null;
}

export interface PublicDuelState {
  /** Stable identity for one encounter, independent of its tile or players. */
  id: string;
  tileIndex: number;
  tileName: string;
  rentAmount: number;
  challenger: PublicDuelSide;
  owner: PublicDuelSide;
  resolution: DuelResolution | null;
  speed?: DuelSpeed;
}

// ---- Answer Result ----

export interface AnswerResult {
  isCorrect: boolean;
  correctAnswer: string;
  newMastery: number;
  previousMastery: number;
  reward: RewardResult;
  streakCount: number;
  streakBroken: boolean;
  /** True when the server auto-submitted because the timer ran out. */
  timedOut: boolean;
  /** This response followed a hint request and supplies no unassisted BKT evidence. */
  assisted: boolean;
  /** Private, operation-specific worked line for the learner who answered. */
  feedback: string;
}

// ---- Rewards ----

export interface RewardResult {
  type: RewardType;
  value: number;
  description: string;
}

export type RewardType =
  | 'DISCOUNT'         // Smart Buy discount
  | 'BONUS_CASH'       // Dice challenge / card bonus
  | 'RENT_HALF'        // Duel draw — rent halved
  | 'LEVEL_UP'         // Property leveled up
  | 'JAIL_BREAK'       // Freed from jail
  | 'NONE';            // No reward (wrong answer — but never a penalty)

// ---- Tile Events ----

export interface TileEvent {
  type: TileType;
  tileIndex: number;
  tileName: string;
  propertyPrice?: number;
  propertyOwner?: string | null;
  rentAmount?: number;
  isMonopoly?: boolean;
  isLeveledUp?: boolean;
  bankOfferAttempted?: boolean;
  bankOfferApproved?: boolean;
  taxAmount?: number;
  card?: ChallengeCard;
  /** The drawn card has not been carried out yet; it is once the drawer acknowledges it. */
  cardPending?: boolean;
  luckyBreakReward?: LuckyBreakReward;
}

// ---- Challenge Cards ----

export interface ChallengeCard {
  id: number;
  name: string;
  description: string;
  isMathCard: boolean;
  effect: CardEffect;
  // Math card rewards (only if isMathCard)
  correctReward?: CardEffect;
  wrongOutcome?: CardEffect;
}

export type CardEffect =
  | { type: 'GAIN_MONEY'; amount: number }
  | { type: 'LOSE_MONEY'; amount: number }
  | { type: 'MOVE_FORWARD'; spaces: number }
  | { type: 'MOVE_BACKWARD'; spaces: number }
  | { type: 'GO_TO_JAIL' }
  | { type: 'COLLECT_FROM_EACH'; amount: number }
  | { type: 'FREE_LEVEL_UP_TOKEN' }
  | { type: 'RENT_SHIELD' }
  | { type: 'DISCOUNT_TOKEN'; percent: number }
  | { type: 'STEAL_FROM_RICHEST'; amount: number }
  | { type: 'NOTHING' };

// ---- Lucky Break ----

export interface LuckyBreakReward {
  type: 'cash' | 'levelUpToken';
  amount?: number;  // RM amount if cash
}

// ---- Game State ----

export interface GameOpening {
  /** Accounts whose board has finished drawing. */
  readyPlayerIds: string[];
  /** The table starts anyway at this time, so one slow device cannot hold it. */
  waitUntil: number;
  /** Set once the table is ready: the first turn begins after the banner. */
  beginsAt: number | null;
}

export interface GameState {
  /** Session id, `game_<ROOMCODE>` — also derives the socket room. */
  id: string;
  /**
   * Durable `Game.id` for this match. Distinct from `id` because room codes are
   * recycled, so two different matches can share one. Every `QuestionAttempt`
   * points here.
   */
  dbGameId: string;
  players: PlayerState[];
  tiles: TileConfig[];
  properties: PropertyState[];
  currentPlayerIndex: number;
  phase: 'LOBBY' | 'PLAYING' | 'FINISHED';
  turnPhase: TurnPhase;
  round: number;
  maxRounds: number;
  diceValues: [number, number];
  diceRollId: number;
  /** Always 2 now. 1 appears only in snapshots saved under the removed one-die roll rule. */
  diceCount: 1 | 2;
  /**
   * A Challenge Card ("Lompat!", "Undur!") has just moved the token. MOVING then
   * moves nobody: it only waits, as after a roll, for the screens to show the
   * move before the new space is resolved and any question's clock starts.
   */
  cardMove?: boolean;
  currentChallenge: MathChallenge | null;
  duelState: DuelState | null;
  pendingTileEvent: TileEvent | null;

  // Challenge card deck
  challengeCardDeck: number[];    // Shuffled card IDs
  challengeCardIndex: number;     // Current position in deck

  // Timing
  gameStartTime: number;          // Unix timestamp ms
  isFinalRound: boolean;          // After clock cap triggers
  /** Set as the game finishes: the last round was played, or the clock ended it. */
  endReason?: GameEndReason;
  /** Present only on a study game. Server-only; never sent to browsers. */
  study?: StudySettings;
  /**
   * 'speed': Math Duels use the Speed Duel rules (every new game, free play and
   * study). Absent (classic rules) only in games saved before Speed Duel.
   */
  duelRules?: 'speed';
  /** Set by socket deadline handling once the current phase has an expiry. */
  phaseDeadline?: number | null;
  /** Server-only phase marker that prevents an expiry from leaking into a new phase. */
  phaseDeadlineFor?: TurnPhase | null;
  /** Server-only identity of the phase that already received disconnect grace. */
  disconnectGraceFor?: string | null;
  /**
   * Present only before the first turn. No bot acts and no turn timer runs until
   * every learner's board has drawn (or the wait cap passes), then the opening
   * banner shows until `beginsAt`.
   */
  opening?: GameOpening | null;

}

// ---- Scoring (End Game) ----

export interface FinalScore {
  playerId: string;
  playerName: string;
  color: string;
  tokenType: PlayerToken;
  isBot: boolean;
  cash: number;
  propertyValue: number;         // Sum of purchase prices
  levelUpValue: number;          // Sum of level-up costs paid
  netWorth: number;              // cash + propertyValue + levelUpValue
  totalCorrect: number;
  totalQuestions: number;
  rank: number;
}

// ---- Post-Game Mastery Report (human players only) ----

export interface MasteryReport {
  playerId: string;
  playerName: string;
  skills: {
    skillName: SkillName;
    mastery: number;              // 0.0 – 1.0
    totalAttempts: number;
    /** P(L) has passed `MASTERY_THRESHOLD`. */
    isMastered: boolean;
    /** Ladder players only: the digit level (1–5) that `mastery` belongs to. */
    level?: number;
  }[];
  bestSkill: SkillName;
  weakestSkill: SkillName;
  overallAccuracy: number;        // totalCorrect / totalQuestions
  /** Right answers and questions this match, so the report can say "3 of 6". */
  totalCorrect: number;
  totalQuestions: number;
}
