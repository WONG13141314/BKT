// Creating a new match: seats, starting money, board and card deck.

import { randomUUID } from 'crypto';
import { GameState, PlayerState, ShadowOf, SpeedBase } from '../game.types';
import { PLAYER_TOKENS, type PlayerToken } from '../game.tokens';
import { SKILL_NAMES, STARTING_MONEY, MAX_ROUNDS } from '../game.constants';
import { BOARD_TILES, initializeProperties } from '../board.config';
import { createShuffledDeck } from '../card.deck';
import { INITIAL_MASTERY } from '../../../bkt/bkt.defaults';
import { answersAcrossLevels, startLadder, type LadderState } from '../../../bkt/ladder';
import type { StudySettings } from '../../study/study';

export interface GamePlayerSeed {
  id: string;
  playerId: string;
  name: string;
  color: string;
  tokenType?: PlayerToken;
  order: number;
  isBot?: boolean;
  botDifficulty?: 'easy' | 'medium' | 'hard';
  /** Study participants only; saved in place of the name. */
  participantCode?: string;
  /**
   * Mastery carried over from this player's previous sessions, keyed by skill
   * name. Absent skills fall back to `INITIAL_MASTERY`, so a first-time player
   * and a returning one take the same code path.
   */
  masteryPriors?: Record<string, number>;
  /**
   * Observations already recorded per skill, carried over from previous
   * sessions. A returning player is not re-gated to easy questions just because
   * this match has only just started.
   */
  attemptPriors?: Record<string, number>;
  /**
   * Ladder levels carried over (bkt/ladder.ts). `masteryPriors` and
   * `attemptPriors` are then the current level's. A skill without one starts at
   * the default level with its stored estimate.
   */
  ladderPriors?: LadderState;
  /** A shadow bot in a single-player study game: the classmate it copies. */
  shadow?: ShadowOf;
  /** Study games: where this player's Speed Duel usual time starts. */
  speedBase?: SpeedBase;
}

export function initializeGameState(
  gameId: string,
  players: GamePlayerSeed[],
  dbGameId: string = randomUUID(),
  study?: StudySettings
): GameState {
  const playerStates: PlayerState[] = players.map((p) => {
    const ladder: LadderState = Object.fromEntries(SKILL_NAMES.map((s) => [s, p.ladderPriors?.[s] ?? startLadder()]));
    return {
    id: p.id,
    playerId: p.playerId,
    name: p.name,
    ...(p.participantCode ? { participantCode: p.participantCode } : {}),
    position: 0,
    money: STARTING_MONEY,
    color: p.color,
    tokenType: p.tokenType ?? PLAYER_TOKENS[p.order % PLAYER_TOKENS.length],
    properties: [],
    isInJail: false,
    jailTurns: 0,
    isBankrupt: false,
    streak: 0,
    totalCorrect: 0,
    totalQuestions: 0,
    hasLevelUpToken: false,
    hasRentShield: false,
    hasDiscountToken: false,
    masteryStates: Object.fromEntries(
      SKILL_NAMES.map((s) => [s, p.masteryPriors?.[s] ?? INITIAL_MASTERY])
    ),
    skillAttempts: Object.fromEntries(
      SKILL_NAMES.map((s) => [s, p.attemptPriors?.[s] ?? 0])
    ),
    // Every level's answers, so the Learning Report can count this game's practice across a level change.
    skillAttemptsAtStart: Object.fromEntries(
      SKILL_NAMES.map((s) => [s, answersAcrossLevels(ladder[s], p.attemptPriors?.[s] ?? 0)])
    ),
    consecutiveFailures: Object.fromEntries(SKILL_NAMES.map((s) => [s, 0])),
    recentQuestionFingerprints: [],
    recentIssuedSkills: [],
    lastQuestionDifficulty: {},
    isBot: p.isBot ?? false,
    botDifficulty: p.botDifficulty,
    ...(p.isBot && p.shadow ? { shadow: p.shadow } : {}),
    ...(p.speedBase ? { speedBase: p.speedBase } : {}),
    ladder,
  };
  });

  // Sort by order
  playerStates.sort((a, b) => {
    const orderA = players.find((p) => p.id === a.id)!.order;
    const orderB = players.find((p) => p.id === b.id)!.order;
    return orderA - orderB;
  });

  return {
    id: gameId,
    dbGameId,
    players: playerStates,
    tiles: BOARD_TILES,
    properties: initializeProperties(),
    currentPlayerIndex: 0,
    phase: 'PLAYING',
    turnPhase: 'ROLL_PHASE',
    round: 1,
    maxRounds: MAX_ROUNDS,
    diceValues: [1, 1],
    diceRollId: 0,
    diceCount: 2,
    currentChallenge: null,
    duelState: null,
    pendingTileEvent: null,
    challengeCardDeck: createShuffledDeck(),
    challengeCardIndex: 0,
    gameStartTime: Date.now(),
    isFinalRound: false,
    // Every new game, free play and study, uses the Speed Duel.
    ...(study ? { study } : {}),
    duelRules: 'speed' as const,
  };
}
