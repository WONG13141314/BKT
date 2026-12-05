// Challenge Cards: drawing, answering and applying their effects.

import { GameState, PlayerState, AnswerResult, RewardResult, TileEvent, CardEffect } from '../game.types';
import { SkillName, DUPLICATE_TOKEN_CASH, GO_SALARY, TOTAL_TILES, formatRM } from '../game.constants';
import { drawCard, getCardById } from '../card.deck';
import { selectChallenge } from '../../../bkt/bkt.selector';
import { gateAttempts, ladderLevels } from '../../../bkt/ladder';
import { sendToJail } from './jail';
import { answerEvidence, buildAnswerResult, getCurrentPlayer, rememberIssuedQuestion, updatePlayerAfterAnswer, updatePlayerInList, updatePlayerMastery, updatePlayerMoney } from './players';

// ---- CHALLENGE CARD ----

export function resolveChallengeCardTile(state: GameState, player: PlayerState): GameState {
  const { card, newIndex, newDeck } = drawCard(state.challengeCardDeck, state.challengeCardIndex);

  const event: TileEvent = {
    type: 'CHALLENGE_CARD',
    tileIndex: player.position,
    tileName: 'Challenge Card',
    card,
    cardPending: true,
  };

  // Every card is drawn and shown to the table first. Nothing happens until the
  // drawer acknowledges it: a luck effect applies then, and a math card's
  // question is issued then, so its timer never runs during the reveal.
  return {
    ...state,
    challengeCardDeck: newDeck,
    challengeCardIndex: newIndex,
    turnPhase: 'CARD_DRAW',
    pendingTileEvent: event,
  };
}

function issueCardQuestion(state: GameState, event: TileEvent): GameState {
  const player = getCurrentPlayer(state);
  const challenge = selectChallenge({
    masteryStates: player.masteryStates,
    context: 'CHALLENGE_CARD',
    consecutiveFailures: player.consecutiveFailures,
    skillAttempts: gateAttempts(player),
    recentQuestionFingerprints: player.recentQuestionFingerprints,
    recentSkillHistory: player.recentIssuedSkills,
    previousDifficultyBySkill: player.lastQuestionDifficulty,
    levelBySkill: ladderLevels(player),
  });

  return {
    ...state,
    players: updatePlayerInList(state.players, state.currentPlayerIndex, (seat) => rememberIssuedQuestion(seat, challenge)),
    turnPhase: 'CARD_MATH_CHALLENGE',
    currentChallenge: challenge,
    pendingTileEvent: event,
  };
}

/** Process a math challenge card answer */
export function processCardChallengeAnswer(
  state: GameState,
  selectedIndex: number | null,
  receivedAt: number = Date.now()
): { newState: GameState; result: AnswerResult } {
  const player = getCurrentPlayer(state);
  const challenge = state.currentChallenge!;
  const card = state.pendingTileEvent?.card || getCardById(8)!;
  const { isCorrect, timedOut, timeMs } = answerEvidence(challenge, selectedIndex, receivedAt);

  const { newMastery, previousMastery } = updatePlayerMastery(
    player, challenge.skillName as SkillName, isCorrect, challenge.difficulty, timedOut,
    challenge.hintRequestedAt !== undefined
  );

  const fallbackEffect: CardEffect = { type: 'GAIN_MONEY', amount: isCorrect ? 80 : 20 };
  // A timeout gets the same consolation as a wrong answer. When only a wrong
  // answer was consoled, an instant random guess earned more on average than
  // thinking until time ran out, which also fed guesses into BKT.
  const cardEffect = (isCorrect ? card?.correctReward : card?.wrongOutcome) || card?.effect || fallbackEffect;
  const effect = withoutDuplicateToken(cardEffect, player);
  const alreadyHeld = effect !== cardEffect ? 'You already have that one, so the bank pays you instead. ' : '';
  const updatedPlayers = updatePlayerAfterAnswer(state, isCorrect, challenge, newMastery, timedOut, timeMs);
  let stateAfterEffect = { ...state, players: updatedPlayers };
  const positionBefore = getCurrentPlayer(stateAfterEffect).position;
  stateAfterEffect = applyCardEffect(stateAfterEffect, effect, getCurrentPlayer(stateAfterEffect));

  // A card reward can move the player. Resolve wherever they ended up, unless
  // the effect was jail, in which case that *is* the outcome.
  const movedPlayer = getCurrentPlayer(stateAfterEffect);
  const wasMoved = movedPlayer.position !== positionBefore && !movedPlayer.isInJail;

  const cardName = card?.name || 'Challenge Card';
  const reward: RewardResult = timedOut
    ? { type: 'NONE', value: 0, description: `Time ran out — ${cardName}: ${describeEffect(effect)}` }
    : isCorrect
    ? { type: 'BONUS_CASH', value: 0, description: `${cardName} — Correct! ${alreadyHeld}${describeEffect(effect)}` }
    : { type: 'NONE', value: 0, description: `${cardName} — ${describeEffect(effect)}` };

  return {
    newState: {
      ...stateAfterEffect,
      turnPhase: wasMoved ? 'RESOLVE_TILE' : 'END_TURN',
      currentChallenge: null,
      pendingTileEvent: null,
    },
    result: buildAnswerResult(isCorrect, challenge, newMastery, previousMastery, reward, player, timedOut),
  };
}

/**
 * The drawer has seen the card: carry it out.
 *
 * A math card issues its question now. A luck card applies its effect now, so
 * money and pieces change after the table has read the card, not before.
 *
 * "Lompat!" (advance 3) and "Undur!" (back 2) move the token, and until Phase 6
 * the turn simply ended there — you could be teleported onto an unowned property
 * and never be offered it, or onto an opponent's and pay nothing. If the card
 * moved you, the tile you actually landed on is resolved once every screen
 * has shown the move (MOVING with `cardMove`, as after a roll).
 *
 * Jail is the exception: "Polis!" moves you too, but being sent to jail is the
 * whole effect and there is nothing further to resolve.
 */
export function acknowledgeCard(state: GameState): GameState {
  const event = state.pendingTileEvent;
  // Snapshots saved before cards waited for acknowledgement have already
  // applied their effect; `cardPending` is absent there, so nothing repeats.
  const card = event?.cardPending ? event.card : undefined;
  if (event && card?.isMathCard) return issueCardQuestion(state, { ...event, cardPending: false });

  const stateAfterCard = card
    ? applyCardEffect(state, withoutDuplicateToken(card.effect, getCurrentPlayer(state)), getCurrentPlayer(state))
    : state;
  const player = getCurrentPlayer(stateAfterCard);
  const drawnAt = event?.tileIndex;
  const wasMoved = drawnAt !== undefined && player.position !== drawnAt && !player.isInJail;

  // A card move is shown on the board, as a roll is, before the new space is
  // resolved: otherwise a duel or question opened before the token had moved.
  return {
    ...stateAfterCard,
    turnPhase: wasMoved ? 'MOVING' : 'END_TURN',
    cardMove: wasMoved,
    pendingTileEvent: null,
  };
}

/**
 * A player holds at most one of each token. Winning one they already have used
 * to change nothing while the card still announced a prize.
 */
function withoutDuplicateToken(effect: CardEffect, player: PlayerState): CardEffect {
  const alreadyHeld =
    effect.type === 'FREE_LEVEL_UP_TOKEN' ? player.hasLevelUpToken
    : effect.type === 'RENT_SHIELD' ? player.hasRentShield
    : effect.type === 'DISCOUNT_TOKEN' ? player.hasDiscountToken
    : false;
  return alreadyHeld ? { type: 'GAIN_MONEY', amount: DUPLICATE_TOKEN_CASH } : effect;
}

function applyCardEffect(state: GameState, effect: CardEffect, player: PlayerState): GameState {
  const playerIdx = state.currentPlayerIndex;

  switch (effect.type) {
    case 'GAIN_MONEY':
      return updatePlayerMoney(state, playerIdx, effect.amount);
    case 'LOSE_MONEY':
      return updatePlayerMoney(state, playerIdx, -effect.amount);
    case 'COLLECT_FROM_EACH': {
      const otherPlayers = state.players.filter((p, i) => i !== playerIdx && !p.isBankrupt);
      const totalCollected = otherPlayers.length * effect.amount;
      const players = state.players.map((p, i) => {
        if (i === playerIdx) return { ...p, money: p.money + totalCollected };
        if (!p.isBankrupt) return { ...p, money: p.money - effect.amount };
        return p;
      });
      return { ...state, players };
    }
    case 'MOVE_FORWARD': {
      const newPos = (player.position + effect.spaces) % TOTAL_TILES;
      const passedGo = newPos < player.position;
      return {
        ...state,
        players: updatePlayerInList(state.players, playerIdx, (p) => ({
          ...p,
          position: newPos,
          money: passedGo ? p.money + GO_SALARY : p.money,
        })),
      };
    }
    case 'MOVE_BACKWARD': {
      let newPos = player.position - effect.spaces;
      if (newPos < 0) newPos += TOTAL_TILES;
      return {
        ...state,
        players: updatePlayerInList(state.players, playerIdx, (p) => ({
          ...p,
          position: newPos,
        })),
      };
    }
    case 'GO_TO_JAIL':
      return sendToJail(state, playerIdx);
    case 'FREE_LEVEL_UP_TOKEN':
      return {
        ...state,
        players: updatePlayerInList(state.players, playerIdx, (p) => ({
          ...p,
          hasLevelUpToken: true,
        })),
      };
    case 'RENT_SHIELD':
      return {
        ...state,
        players: updatePlayerInList(state.players, playerIdx, (p) => ({
          ...p,
          hasRentShield: true,
        })),
      };
    case 'DISCOUNT_TOKEN':
      return {
        ...state,
        players: updatePlayerInList(state.players, playerIdx, (p) => ({
          ...p,
          hasDiscountToken: true,
        })),
      };
    case 'STEAL_FROM_RICHEST': {
      const richest = state.players
        .filter((p, i) => i !== playerIdx && !p.isBankrupt)
        .sort((a, b) => b.money - a.money)[0];
      if (!richest) return state;
      const richestIdx = state.players.findIndex((p) => p.id === richest.id);
      const stealAmount = Math.min(effect.amount, richest.money);
      const players = state.players.map((p, i) => {
        if (i === playerIdx) return { ...p, money: p.money + stealAmount };
        if (i === richestIdx) return { ...p, money: p.money - stealAmount };
        return p;
      });
      return { ...state, players };
    }
    case 'NOTHING':
      return state;
    default:
      return state;
  }
}

function describeEffect(effect: CardEffect): string {
  switch (effect.type) {
    case 'GAIN_MONEY': return `Gained ${formatRM(effect.amount)}!`;
    case 'LOSE_MONEY': return `Lost ${formatRM(effect.amount)}.`;
    case 'MOVE_FORWARD': return `Move forward ${effect.spaces} spaces!`;
    case 'MOVE_BACKWARD': return `Move back ${effect.spaces} spaces.`;
    case 'GO_TO_JAIL': return 'Go to Jail!';
    case 'COLLECT_FROM_EACH': return `Collected ${formatRM(effect.amount)} from each player!`;
    case 'FREE_LEVEL_UP_TOKEN': return 'Your next house is free!';
    case 'RENT_SHIELD': return 'Rent Shield activated!';
    case 'DISCOUNT_TOKEN': return `${effect.percent}% discount on next purchase!`;
    case 'STEAL_FROM_RICHEST': return `Stole ${formatRM(effect.amount)} from the richest player!`;
    case 'NOTHING': return 'Nothing happened.';
    default: return '';
  }
}
