// Rule-based opponents. Each delayed action reads live state rather than a
// precomputed turn that can age questions or overwrite a player's response.
import type { GameState, MathChallenge, PlayerState } from './game.types';
import {
  startRollPhase, buyPropertyFullPrice, startSmartBuyChallenge, processSmartBuyAnswer,
  skipBuy, submitDuelAnswer, acknowledgeCard, processCardChallengeAnswer,
  startJailMathEscape, processJailEscapeAnswer, payBail, waitInJail, endTurn, getCurrentPlayer, buildHouse,
} from './game.engine';
import { BAIL_COST } from './game.constants';
import { getLevelUpCost, ownsFullColorGroup } from './board.config';
import { predictCorrectProbability } from '../../bkt/bkt.engine';
import { getAdjustedParams } from '../../bkt/bkt.selector';
import { INITIAL_MASTERY } from '../../bkt/bkt.defaults';

/** Bots, and human seats temporarily played by a bot while their learner is away. */
export function isBotControlled(player: PlayerState | undefined): boolean {
  return player?.isBot === true || player?.autopilot === true;
}

const BOT_CORRECT_PROBABILITY: Record<string, number> = { easy: 0.30, medium: 0.50, hard: 0.70 };

/** How long an ordinary bot takes over a duel question. */
export const BOT_DUEL_THINK_MS = 2_200;

/**
 * Training-round times come from easy questions (30 s). A medium or hard
 * question has a longer limit (45 s, 60 s), so the classmate's time is
 * stretched in the same proportion.
 */
const SHADOW_TIME_SCALE: Record<1 | 2 | 3, number> = { 1: 1, 2: 1.5, 3: 2 };

/**
 * How likely this bot is to answer correctly. A shadow bot answers as the
 * model predicts its classmate would on this skill and tier; an ordinary bot
 * uses its fixed difficulty setting.
 */
export function botCorrectProbability(player: PlayerState, challenge: Pick<MathChallenge, 'skillName' | 'difficulty'>): number {
  if (player.shadow) {
    const mastery = player.masteryStates[challenge.skillName] ?? INITIAL_MASTERY;
    return predictCorrectProbability(mastery, getAdjustedParams(challenge.difficulty));
  }
  return BOT_CORRECT_PROBABILITY[player.botDifficulty ?? 'medium'];
}

/** A stable pick for this question, so a restored room waits exactly as long as before. */
function pickFor(id: string, count: number): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return hash % count;
}

/**
 * How long a shadow bot takes over a question: one of its classmate's
 * training-round times, stretched for the tier and kept just inside the time
 * limit. Null for an ordinary bot, which keeps its usual delay.
 */
export function shadowAnswerDelayMs(player: PlayerState | undefined, challenge: Pick<MathChallenge, 'id' | 'difficulty' | 'timeLimit'>): number | null {
  const times = player?.shadow?.responseTimesMs.filter((time) => Number.isFinite(time) && time > 0) ?? [];
  if (times.length === 0) return null;
  const stretched = times[pickFor(challenge.id, times.length)] * SHADOW_TIME_SCALE[challenge.difficulty];
  return Math.round(Math.min(Math.max(stretched, 1_000), challenge.timeLimit * 1_000 - 1_000));
}

function answerAs(player: PlayerState, challenge: MathChallenge): number {
  if (Math.random() < botCorrectProbability(player, challenge)) return challenge.correctIndex;
  const wrongIndices = challenge.options.map((_, index) => index).filter((index) => index !== challenge.correctIndex);
  return wrongIndices[Math.floor(Math.random() * wrongIndices.length)];
}

/**
 * In a Speed Duel an ordinary bot (or an away learner's autopilot) takes
 * between half and one and a half times its usual time, so it is sometimes
 * quicker than usual and sometimes slower, like a person. Stable per question.
 */
export function speedDuelBotDelayMs(usualMs: number, challenge: Pick<MathChallenge, 'id' | 'timeLimit'>): number {
  const spread = 0.5 + pickFor(challenge.id, 1_000) / 1_000;
  return Math.round(Math.min(Math.max(usualMs * spread, 1_000), challenge.timeLimit * 1_000 - 1_000));
}

/**
 * When a bot duellist's answer is due. A shadow bot answers at its own pace
 * from the moment the duel question appeared; in a Speed Duel an ordinary bot
 * answers around its usual time; otherwise an ordinary bot answers when the
 * duel timer fires (null).
 */
export function botDuelAnswerDueAt(player: PlayerState | undefined, challenge: MathChallenge, usualMs?: number): number | null {
  const delay = shadowAnswerDelayMs(player, challenge)
    ?? (usualMs !== undefined ? speedDuelBotDelayMs(usualMs, challenge) : null);
  return delay === null ? null : challenge.startedAt + delay;
}

/** A duellist's usual time in a Speed Duel; undefined in a classic duel. */
export function duelUsualMs(duel: NonNullable<GameState['duelState']>, side: 'challenger' | 'owner'): number | undefined {
  return duel.speed ? (side === 'challenger' ? duel.speed.challengerUsualMs : duel.speed.ownerUsualMs) : undefined;
}

/**
 * Bot duellists answer through the same current-question grading path. With
 * `now`, a shadow bot answers only once its own time has come, so two bots in
 * one duel can answer at different moments.
 */
export function submitBotDuelAnswers(state: GameState, now?: number): GameState {
  const duel = state.duelState;
  if (!duel || duel.resolution) return state;
  let next = state;
  for (const key of ['challenger', 'owner'] as const) {
    const side = duel[key];
    if (side.selectedIndex !== null || side.timedOut) continue;
    const player = next.players.find((candidate) => candidate.id === side.playerId);
    if (!player || !isBotControlled(player)) continue;
    const due = botDuelAnswerDueAt(player, side.challenge, duelUsualMs(duel, key));
    if (now !== undefined && due !== null && due > now) continue;
    next = submitDuelAnswer(next, side.playerId, answerAs(player, side.challenge));
  }
  return next;
}

/**
 * Cash a bot keeps after paying for a house, so building never leaves it
 * short of the next rent. A free-house token needs no cash.
 */
export const BOT_BUILD_RESERVE = 100;

/**
 * Where this bot builds a house now, or null. Pupils may build on a full colour
 * set, so bots do too: otherwise a classmate could raise their rents with a
 * house while a computer opponent never could, and the two study modes would
 * differ in more than who the opponents are. One house per step, so each one
 * is seen arriving; the cheapest first, which keeps the most cash in hand.
 */
export function botBuildTarget(state: GameState): number | null {
  if (state.turnPhase !== 'END_TURN') return null;
  const player = getCurrentPlayer(state);
  const options = state.properties
    .filter((property) => {
      const tile = state.tiles[property.tileIndex];
      return !!tile && tile.type === 'PROPERTY' && !!tile.colorGroup
        && property.ownerId === player.id && !property.isLeveledUp
        && ownsFullColorGroup(player.properties, tile.colorGroup)
        && (player.hasLevelUpToken || player.money - getLevelUpCost(tile) >= BOT_BUILD_RESERVE);
    })
    .sort((a, b) => getLevelUpCost(state.tiles[a.tileIndex]) - getLevelUpCost(state.tiles[b.tileIndex]));
  return options[0]?.tileIndex ?? null;
}

function botJailDecision(player: PlayerState): 'math' | 'bail' | 'wait' {
  if (Math.random() < 0.7) return 'math';
  return player.money >= BAIL_COST ? 'bail' : 'wait';
}

/** Presentation delays precede exactly one action. Movement waits for viewers. */
export function getBotActionDelay(state: GameState): number | null {
  if (state.phase !== 'PLAYING' || !isBotControlled(getCurrentPlayer(state))) return null;
  switch (state.turnPhase) {
    case 'ROLL_PHASE': return 800;
    case 'BUY_DECISION': return 500;
    case 'SMART_BUY_CHALLENGE':
    case 'CARD_MATH_CHALLENGE':
    case 'JAIL_CHALLENGE':
      // A shadow bot takes as long as its classmate would.
      return (state.currentChallenge && shadowAnswerDelayMs(getCurrentPlayer(state), state.currentChallenge)) ?? 1_500;
    // The camera reaches the deck, the card lifts, turns and rises (about 2.3 s),
    // then the table needs a moment to read it.
    case 'CARD_DRAW': return 5_000;
    case 'JAIL_DECISION': return 500;
    case 'END_TURN': {
      // A house the bot has just built stays in view for a moment before the turn moves on.
      const event = state.pendingTileEvent;
      if (event?.isLeveledUp && event.propertyOwner === getCurrentPlayer(state).id) return 1_200;
      return state.duelState?.resolution ? 6_000 : 800;
    }
    // Presentation completion and duel settlement have separate handlers.
    case 'MOVING':
    case 'MATH_DUEL':
    case 'RESOLVE_TILE': return null;
  }
}

export interface BotStep {
  state: GameState;
  action: string;
  /** For an answer: whether it was right, so onlookers see the outcome as for a person. */
  outcome?: { isCorrect: boolean; timedOut: boolean };
}

function answered(action: string, answer: { newState: GameState; result: { isCorrect: boolean; timedOut?: boolean } }): BotStep {
  return {
    state: answer.newState,
    action,
    outcome: { isCorrect: answer.result.isCorrect, timedOut: answer.result.timedOut === true },
  };
}

/** Compute one action when its delay has elapsed, from the latest state. */
export function executeBotStep(state: GameState): BotStep | null {
  if (getBotActionDelay(state) === null) return null;
  const player = getCurrentPlayer(state);
  switch (state.turnPhase) {
    case 'ROLL_PHASE': return { state: startRollPhase(state), action: 'roll' };
    case 'BUY_DECISION': {
      const event = state.pendingTileEvent;
      if (!event || typeof event.propertyPrice !== 'number') return { state: skipBuy(state), action: 'skip_buy' };
      if (event.propertyPrice > player.money * 0.5) return { state: skipBuy(state), action: 'skip_buy' };
      return event.bankOfferAttempted
        ? { state: buyPropertyFullPrice(state), action: 'buy_full' }
        : { state: startSmartBuyChallenge(state), action: 'smart_buy_start' };
    }
    case 'SMART_BUY_CHALLENGE':
      return state.currentChallenge
        ? answered('smart_buy_answer', processSmartBuyAnswer(state, answerAs(player, state.currentChallenge)))
        : null;
    case 'CARD_DRAW': return { state: acknowledgeCard(state), action: 'card_ack' };
    case 'CARD_MATH_CHALLENGE':
      return state.currentChallenge
        ? answered('card_answer', processCardChallengeAnswer(state, answerAs(player, state.currentChallenge)))
        : null;
    case 'JAIL_DECISION': {
      const decision = botJailDecision(player);
      if (decision === 'math') return { state: startJailMathEscape(state), action: 'jail_math_start' };
      if (decision === 'bail') return { state: payBail(state), action: 'jail_bail' };
      return { state: waitInJail(state), action: 'jail_wait' };
    }
    case 'JAIL_CHALLENGE':
      return state.currentChallenge
        ? answered('jail_answer', processJailEscapeAnswer(state, answerAs(player, state.currentChallenge)))
        : null;
    case 'END_TURN': {
      const target = botBuildTarget(state);
      if (target !== null) {
        const built = buildHouse(state, target);
        if (built !== state) return { state: built, action: 'build_house' };
      }
      return { state: endTurn(state), action: 'end_turn' };
    }
    default: return null;
  }
}
