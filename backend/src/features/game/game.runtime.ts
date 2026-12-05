// ============================================
// Game Service — Mathopoly
// Bridges game engine with socket layer
// Manages active game sessions in memory
// ============================================

import {
  initializeGameState,
  getCurrentPlayer,
  startRollPhase,
  movePlayer,
  resolveTileEvent,
  buyPropertyFullPrice,
  buildHouse,
  startSmartBuyChallenge,
  processSmartBuyAnswer,
  skipBuy,
  submitDuelAnswer,
  bothDuellistsAnswered,
  expireDuelSides,
  resolveDuel,
  acknowledgeCard,
  processCardChallengeAnswer,
  startJailMathEscape,
  processJailEscapeAnswer,
  payBail,
  waitInJail,
  endTurn,
  calculateFinalScores,
  generateMasteryReport,
  requestChallengeHint,
  answerAcceptedUntil,
} from './game.engine';
import type { GamePlayerSeed } from './game.engine';
import {
  GameState,
  FinalScore,
  MasteryReport,
  AnswerResult,
  TurnPhase,
  DuelState,
  DuelResolution,
} from './game.types';
import { executeBotStep, isBotControlled, submitBotDuelAnswers, type BotStep } from './bot.engine';
import type { GamePersistencePort, GameStateStore } from './game.persistence.types';
import { RECENT_SKILL_HISTORY_LIMIT } from '../../bkt/bkt.selector';
import { SKILL_NAMES, type SkillName } from './game.constants';
import type { StudySettings } from '../study/study';
import { trackWaiting } from './engine/waiting';
import { classSpeedFactors, SHADOW_TIER_FACTOR, speedBaseFor, speedBaseFromHistory, type SpeedHistorySample } from './engine/speed';
import { ladderRecordOf } from '../../bkt/ladder';

/** A game that may not start yet. Its message is written for the players' screen. */
export class GameStartError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GameStartError';
  }
}

export interface GameRuntimeOptions {
  stateStore?: GameStateStore;
  persistence: GamePersistencePort;
}

/** Builds the unchanged game rules around state and persistence owned by one runtime. */
export function createGameService(options: GameRuntimeOptions) {
  const activeGames = options.stateStore ?? new Map<string, GameState>();
  const { loadMasteryPriorsAfterWrites, loadStudySnapshots, loadShadowSources, loadSpeedSamples, loadSpeedHistory, newGameId, recordAttempt } = options.persistence;

  /** Backward-compatible state boundary for sessions persisted by older releases. */
  function normalizeRestoredState(state: GameState): GameState {
    // Deserialized snapshots predate the current type contract, so inspect the
    // raw boundary value without putting obsolete auction fields back in the
    // live state types.
    const rawState = state as unknown as Record<string, unknown>;
    const liveTurnPhases = new Set<TurnPhase>([
      'ROLL_PHASE', 'MOVING', 'RESOLVE_TILE', 'BUY_DECISION',
      'SMART_BUY_CHALLENGE', 'MATH_DUEL', 'CARD_DRAW',
      'CARD_MATH_CHALLENGE', 'JAIL_DECISION', 'JAIL_CHALLENGE', 'END_TURN',
    ]);
    const wasLegacyPhase = !liveTurnPhases.has(rawState.turnPhase as TurnPhase);
    const { auctionState: _legacyAuctionState, ...withoutAuction } = rawState;
    const currentState = withoutAuction as unknown as GameState;

    return {
      ...currentState,
      turnPhase: wasLegacyPhase ? 'END_TURN' : currentState.turnPhase,
      currentChallenge: wasLegacyPhase ? null : currentState.currentChallenge,
      pendingTileEvent: wasLegacyPhase ? null : currentState.pendingTileEvent,
      phaseDeadline: wasLegacyPhase ? null : currentState.phaseDeadline,
      phaseDeadlineFor: wasLegacyPhase ? null : currentState.phaseDeadlineFor,
      players: currentState.players.map((player) => ({
        ...player,
        recentQuestionFingerprints: Array.isArray(player.recentQuestionFingerprints)
          ? player.recentQuestionFingerprints.slice(-8)
          : [],
        recentIssuedSkills: Array.isArray(player.recentIssuedSkills)
          ? player.recentIssuedSkills.filter((skill): skill is SkillName => SKILL_NAMES.includes(skill)).slice(-RECENT_SKILL_HISTORY_LIMIT)
          : [],
        lastQuestionDifficulty: Object.fromEntries(
          Object.entries(player.lastQuestionDifficulty ?? {}).filter(
            ([skill, difficulty]) => SKILL_NAMES.includes(skill as SkillName) && [1, 2, 3].includes(difficulty)
          )
        ),
      })),
    };
  }

  /**
   * Every answer submission has the same shape: check the phase, grade it, store
   * the new state, log the attempt. Routing all six through here means the
   * research log cannot drift out of sync with gameplay — including timeouts,
   * which reach the engine via `resolveStalledTurn` rather than a socket event.
   */
  function submitAnswer(
    gameId: string,
    requiredPhase: TurnPhase,
    process: (
      state: GameState,
      selectedIndex: number | null,
      receivedAt?: number
    ) => { newState: GameState; result: AnswerResult },
    selectedIndex: number | null,
    receivedAt: number = Date.now()
  ): { state: GameState; result: AnswerResult } | null {
    const state = activeGames.get(gameId);
    if (!state || state.turnPhase !== requiredPhase || !state.currentChallenge) return null;

    // Captured before grading — the engine clears the challenge as it resolves.
    const challenge = state.currentChallenge;
    const player = state.players[state.currentPlayerIndex];
    const acceptedIndex = receivedAt >= answerAcceptedUntil(challenge) ? null : selectedIndex;

    const { newState, result } = process(state, acceptedIndex, receivedAt);
    activeGames.set(gameId, newState);

    // Fire-and-forget: gameplay never waits on the database.
    recordAttempt({
      player,
      dbGameId: state.dbGameId,
      challenge,
      selectedIndex: acceptedIndex,
      timeMs: Math.max(0, receivedAt - challenge.startedAt),
      previousMastery: result.previousMastery,
      newMastery: result.newMastery,
      isCorrect: result.isCorrect,
      ...(challenge.level !== undefined ? {
        ladderAfter: ladderRecordOf(newState.players.find((p) => p.id === player.id), challenge.skillName),
      } : {}),
    });

    return { state: newState, result };
  }

  /**
   * Log both sides of a settled duel.
   *
   * This is the only place a player produces evidence on someone else's turn. A
   * landlord who is landed on three times contributes three extra observations
   * without waiting for their own turn to come round, which is a large part of
   * why the duel exists at all.
   *
   * `state` must be the post-resolution state — `applyAnswerToPlayer` has already
   * incremented the counters, and the before/after masteries live on each side.
   */
  function recordDuelAttempts(duel: DuelState, state: GameState): void {
    for (const key of ['challenger', 'owner'] as const) {
      const side = duel[key];
      const player = state.players.find((p) => p.id === side.playerId);
      if (!player || side.previousMastery === null || side.newMastery === null) continue;
      const resolution = duel.resolution;
      const speed = duel.speed && resolution?.speed ? resolution.speed[key] : null;
      const won = key === 'challenger' ? 'CHALLENGER_WINS' : 'OWNER_WINS';
      const lost = key === 'challenger' ? 'OWNER_WINS' : 'CHALLENGER_WINS';

      recordAttempt({
        player,
        dbGameId: state.dbGameId,
        challenge: side.challenge,
        // A side that never answered is logged as explicit no-answer evidence.
        selectedIndex: side.selectedIndex,
        timeMs: side.timeMs ?? 0,
        previousMastery: side.previousMastery,
        newMastery: side.newMastery,
        isCorrect: side.isCorrect === true,
        ...(side.challenge.level !== undefined ? { ladderAfter: ladderRecordOf(player, side.challenge.skillName) } : {}),
        ...(speed && resolution ? { speedDuel: {
          usualMs: key === 'challenger' ? duel.speed!.challengerUsualMs : duel.speed!.ownerUsualMs,
          ratio: speed.ratio,
          coins: speed.coins,
          result: resolution.outcome === won ? 'WON' : resolution.outcome === lost ? 'LOST' : 'DRAW',
        } } : {}),
      });
    }
  }

  const gameService = {
    // ---- Lifecycle ----

    createGame: async (gameId: string, players: GamePlayerSeed[], study?: StudySettings): Promise<GameState> => {
      // Resume each returning player's BKT chain. Bots have no Player row.
      const humanIds = players.filter((p) => !p.isBot).map((p) => p.playerId);
      // A study game starts from the training-round snapshot instead: both of a
      // pupil's games then begin from the same estimates, with nothing forgotten
      // and nothing learnt in the other game mixed in.
      const fromSnapshot = study && loadStudySnapshots;
      const priors = fromSnapshot
        ? await loadStudySnapshots(humanIds)
        : await loadMasteryPriorsAfterWrites(humanIds);
      if (fromSnapshot && humanIds.some((id) => !priors.has(id))) {
        throw new GameStartError('Everyone must finish the training round first.');
      }

      // In a single-player study game each bot copies one real group-mate
      // (a shadow bot), so the computer opponents are as strong and as quick as
      // the classmates this pupil plays against in the other mode.
      const shadows = study?.mode === 'SOLO' && loadShadowSources
        ? await loadShadowSources(study.groupCode, humanIds)
        : [];
      const botSeats = players.filter((p) => p.isBot).sort((a, b) => a.order - b.order);
      const shadowFor = new Map(botSeats.flatMap((seat, index) => (shadows[index] ? [[seat.id, shadows[index]] as const] : [])));

      // Speed Duel in a study game: each pupil's usual time starts from their own
      // training times, corrected by what earlier pupils' real answers show.
      const classFactor = study && loadSpeedSamples
        ? classSpeedFactors(await loadSpeedSamples())
        : { 1: 1, 2: 1, 3: 1 } as const;
      // Free play: a returning player starts from their own earlier answers.
      // Only a better starting guess, so a failed lookup never stops a game.
      const history = !study && loadSpeedHistory && humanIds.length > 0
        ? await loadSpeedHistory(humanIds).catch(() => new Map<string, SpeedHistorySample[]>())
        : new Map<string, SpeedHistorySample[]>();

      const seeded = players.map((p) => {
        const source = shadowFor.get(p.id);
        if (source) {
          const speedBase = speedBaseFor(source.responseTimesMs, SHADOW_TIER_FACTOR);
          return {
            ...p,
            masteryPriors: source.priors.mastery,
            attemptPriors: source.priors.attempts,
            ...(source.priors.ladder ? { ladderPriors: source.priors.ladder } : {}),
            shadow: { of: source.participantCode, responseTimesMs: source.responseTimesMs },
            ...(speedBase ? { speedBase } : {}),
          };
        }
        const prior = p.isBot ? undefined : priors.get(p.playerId);
        const speedBase = study
          ? speedBaseFor(prior?.responseTimesMs, classFactor)
          : p.isBot ? undefined : speedBaseFromHistory(history.get(p.playerId));
        return {
          ...p, masteryPriors: prior?.mastery, attemptPriors: prior?.attempts,
          ...(prior?.ladder ? { ladderPriors: prior.ladder } : {}),
          ...(speedBase ? { speedBase } : {}),
        };
      });

      const state = initializeGameState(gameId, seeded, newGameId(), study);
      activeGames.set(gameId, state);
      return state;
    },

    getGame: async (gameId: string): Promise<GameState | null> => {
      return activeGames.get(gameId) ?? null;
    },

    getGameSync: (gameId: string): GameState | null => {
      return activeGames.get(gameId) ?? null;
    },

    listGames: (): GameState[] => [...activeGames.values()],

    /** Bring every pupil's waiting clock up to date; the room calls this after each change. */
    trackWaiting: (now: number = Date.now()): void => {
      for (const state of [...activeGames.values()]) {
        const next = trackWaiting(state, now);
        if (next !== state) activeGames.set(state.id, next);
      }
    },

    /** Plain room-owned state; no transport connections or timer handles. */
    snapshot: (): GameState[] => structuredClone([...activeGames.values()]),

    restore: (states: GameState[]): void => {
      for (const state of activeGames.values()) activeGames.delete(state.id);
      for (const state of states) activeGames.set(state.id, normalizeRestoredState(state));
    },

    requestHint: (gameId: string, seatId: string, challengeId: string, requestedAt: number = Date.now()) => {
      const state = activeGames.get(gameId);
      if (!state) return null;
      const outcome = requestChallengeHint(state, seatId, challengeId, requestedAt);
      if (!outcome) return null;
      activeGames.set(gameId, outcome.newState);
      return { state: outcome.newState, challenge: outcome.challenge };
    },

    /**
     * Hand a human seat to a bot while its learner is away, or give it back.
     * Returns null when nothing changes, so callers publish only real changes.
     */
    setAutopilot: (gameId: string, accountId: string, enabled: boolean): GameState | null => {
      const state = activeGames.get(gameId);
      if (!state || state.phase !== 'PLAYING') return null;
      const index = state.players.findIndex((seat) => seat.playerId === accountId && !seat.isBot);
      const seat = state.players[index];
      if (!seat || seat.isBankrupt || (seat.autopilot === true) === enabled) return null;
      const players = state.players.map((candidate, i) => i === index ? { ...candidate, autopilot: enabled } : candidate);
      const next = { ...state, players };
      activeGames.set(gameId, next);
      return next;
    },

    removeGame: (gameId: string): void => {
      activeGames.delete(gameId);
    },

    /**
     * Overwrite a session's state wholesale. Used to rehydrate a game after a
     * server restart, and by tests to set up a specific phase directly.
     */
    replaceState: (gameId: string, state: GameState): GameState => {
      const normalized = normalizeRestoredState(state);
      activeGames.set(gameId, normalized);
      return normalized;
    },

    // ---- Roll Phase ----

    startRoll: (gameId: string): GameState | null => {
      const state = activeGames.get(gameId);
      if (!state || state.turnPhase !== 'ROLL_PHASE') return null;

      const newState = startRollPhase(state);
      activeGames.set(gameId, newState);
      return newState;
    },

    // ---- Movement ----

    executeMove: (gameId: string): GameState | null => {
      const state = activeGames.get(gameId);
      if (!state || state.turnPhase !== 'MOVING') return null;

      const movedState = movePlayer(state);
      const resolvedState = resolveTileEvent(movedState);
      activeGames.set(gameId, resolvedState);
      return resolvedState;
    },

    /**
     * Resolve the tile the player is already standing on, without moving them.
     *
     * Needed because a challenge card can teleport a player ("Lompat!", "Undur!").
     * `executeMove` would roll them forward again by the dice, which is not what a
     * card move means.
     */
    resolveTile: (gameId: string): GameState | null => {
      const state = activeGames.get(gameId);
      if (!state || state.turnPhase !== 'RESOLVE_TILE') return null;

      const resolved = resolveTileEvent(state);
      activeGames.set(gameId, resolved);
      return resolved;
    },

    // ---- Buy Property ----

    buyFull: (gameId: string): GameState | null => {
      const state = activeGames.get(gameId);
      if (!state || state.turnPhase !== 'BUY_DECISION') return null;

      const newState = buyPropertyFullPrice(state);
      activeGames.set(gameId, newState);
      return newState;
    },

    startSmartBuy: (gameId: string): GameState | null => {
      const state = activeGames.get(gameId);
      if (!state || state.turnPhase !== 'BUY_DECISION') return null;

      const newState = startSmartBuyChallenge(state);
      if (newState === state) return null;
      activeGames.set(gameId, newState);
      return newState;
    },

    submitSmartBuyAnswer: (
      gameId: string,
      selectedIndex: number | null,
      receivedAt?: number
    ): { state: GameState; result: AnswerResult } | null =>
      submitAnswer(gameId, 'SMART_BUY_CHALLENGE', processSmartBuyAnswer, selectedIndex, receivedAt),

    skipBuy: (gameId: string): GameState | null => {
      const state = activeGames.get(gameId);
      if (!state || state.turnPhase !== 'BUY_DECISION') return null;

      const newState = skipBuy(state);
      activeGames.set(gameId, newState);
      return newState;
    },

    buildHouse: (gameId: string, tileIndex: number): GameState | null => {
      const state = activeGames.get(gameId);
      if (!state || state.phase !== 'PLAYING' || state.turnPhase !== 'END_TURN') return null;

      const newState = buildHouse(state, tileIndex);
      if (newState === state) return null;
      activeGames.set(gameId, newState);
      return newState;
    },

    // ---- Math Duel ----

    /** Clear the current reveal without ending the active player's turn. */
    continueDuel: (gameId: string, duelId: string): GameState | null => {
      const state = activeGames.get(gameId);
      const duel = state?.duelState;
      if (!state || state.phase !== 'PLAYING' || state.turnPhase !== 'END_TURN' || !duel?.resolution) return null;
      if (`${duel.challenger.challenge.id}:${duel.owner.challenge.id}` !== duelId) return null;

      const newState = { ...state, duelState: null };
      activeGames.set(gameId, newState);
      return newState;
    },

    /**
     * Record one duellist's answer, then settle if both sides are in.
     *
     * Returns `resolution` only on the submission that completes the duel, so the
     * socket layer can broadcast the reveal exactly once.
     */
    submitDuelAnswer: (
      gameId: string,
      playerId: string,
      selectedIndex: number | null,
      receivedAt?: number
    ): { state: GameState; resolution: DuelResolution | null } | null => {
      const state = activeGames.get(gameId);
      if (!state || state.turnPhase !== 'MATH_DUEL' || !state.duelState) return null;

      // Bot answers are scheduled separately; a human response must not fast-forward
      // the opponent's thinking delay or turn playback.
      const next = submitDuelAnswer(state, playerId, selectedIndex, receivedAt);

      if (!bothDuellistsAnswered(next)) {
        activeGames.set(gameId, next);
        return { state: next, resolution: null };
      }

      const settled = resolveDuel(next);
      activeGames.set(gameId, settled.newState);
      recordDuelAttempts(settled.duel, settled.newState);

      return { state: settled.newState, resolution: settled.resolution };
    },

    /**
     * Submit any duel side belonging to a bot, then settle if that completes it.
     * Returns null when there is no open duel or no bot left to answer.
     */
    submitBotDuelAnswers: (
      gameId: string,
      now?: number
    ): { state: GameState; resolution: DuelResolution | null } | null => {
      const state = activeGames.get(gameId);
      if (!state || state.turnPhase !== 'MATH_DUEL' || !state.duelState) return null;
      if (state.duelState.resolution) return null;

      const next = submitBotDuelAnswers(state, now);
      if (next === state) return null; // No bot was waiting.

      if (!bothDuellistsAnswered(next)) {
        activeGames.set(gameId, next);
        return { state: next, resolution: null };
      }

      const settled = resolveDuel(next);
      activeGames.set(gameId, settled.newState);
      recordDuelAttempts(settled.duel, settled.newState);

      return { state: settled.newState, resolution: settled.resolution };
    },

    /** Close elapsed duel sides and settle once both answers are final. */
    forceResolveDuel: (
      gameId: string
    ): { state: GameState; resolution: DuelResolution | null } | null => {
      const state = activeGames.get(gameId);
      if (!state || state.turnPhase !== 'MATH_DUEL' || !state.duelState) return null;

      const expired = expireDuelSides(state);
      if (!bothDuellistsAnswered(expired)) {
        activeGames.set(gameId, expired);
        return { state: expired, resolution: null };
      }

      const settled = resolveDuel(expired);
      activeGames.set(gameId, settled.newState);
      recordDuelAttempts(settled.duel, settled.newState);

      return { state: settled.newState, resolution: settled.resolution };
    },

    // ---- Challenge Cards ----

    acknowledgeCard: (gameId: string): GameState | null => {
      const state = activeGames.get(gameId);
      if (!state || state.turnPhase !== 'CARD_DRAW') return null;

      const newState = acknowledgeCard(state);
      activeGames.set(gameId, newState);
      return newState;
    },

    submitCardAnswer: (
      gameId: string,
      selectedIndex: number | null,
      receivedAt?: number
    ): { state: GameState; result: AnswerResult } | null =>
      submitAnswer(gameId, 'CARD_MATH_CHALLENGE', processCardChallengeAnswer, selectedIndex, receivedAt),

    // ---- Jail ----

    jailMathEscape: (gameId: string): GameState | null => {
      const state = activeGames.get(gameId);
      if (!state || state.turnPhase !== 'JAIL_DECISION') return null;

      const newState = startJailMathEscape(state);
      activeGames.set(gameId, newState);
      return newState;
    },

    submitJailAnswer: (
      gameId: string,
      selectedIndex: number | null,
      receivedAt?: number
    ): { state: GameState; result: AnswerResult } | null =>
      submitAnswer(gameId, 'JAIL_CHALLENGE', processJailEscapeAnswer, selectedIndex, receivedAt),

    payBail: (gameId: string): GameState | null => {
      const state = activeGames.get(gameId);
      if (!state || state.turnPhase !== 'JAIL_DECISION') return null;

      const newState = payBail(state);
      // The engine leaves the state unchanged when bail is unaffordable.
      if (newState === state) return null;
      activeGames.set(gameId, newState);
      return newState;
    },

    waitInJail: (gameId: string): GameState | null => {
      const state = activeGames.get(gameId);
      if (!state || state.turnPhase !== 'JAIL_DECISION') return null;

      const newState = waitInJail(state);
      activeGames.set(gameId, newState);
      return newState;
    },

    // ---- End Turn ----

    endTurn: (gameId: string): GameState | null => {
      const state = activeGames.get(gameId);
      // A finished game keeps END_TURN as its last phase; it has no next turn.
      if (!state || state.phase !== 'PLAYING' || state.turnPhase !== 'END_TURN') return null;

      const newState = endTurn(state);
      activeGames.set(gameId, newState);
      return newState;
    },

    // ---- Bot Turn ----

    executeBotStep: (gameId: string): BotStep | null => {
      const state = activeGames.get(gameId);
      if (!state) return null;

      const player = getCurrentPlayer(state);
      if (!isBotControlled(player)) return null;

      const step = executeBotStep(state);
      if (step) activeGames.set(gameId, step.state);
      return step;
    },

    // ---- Stall recovery ----

    /**
     * Force the current phase forward when the active player has run out of time
     * or vanished. Challenges submit an invalid index (never the correct one);
     * decisions take the option that costs the player least.
     *
     * Without this a single unanswered question or closed browser tab wedges the
     * room permanently — every other player is left waiting on a turn that will
     * never end.
     */
    resolveStalledTurn: (
      gameId: string
    ): { state: GameState; result: AnswerResult | null } | null => {
      const state = activeGames.get(gameId);
      if (!state || state.phase !== 'PLAYING') return null;

      const advanced = (next: GameState | null) =>
        next ? { state: next, result: null } : null;

      // Null is explicit no-answer evidence, distinct from an incorrect choice.
      const NO_ANSWER = null;

      switch (state.turnPhase) {
        case 'ROLL_PHASE':
          return advanced(gameService.startRoll(gameId));
        case 'MOVING':
          return advanced(gameService.executeMove(gameId));
        case 'SMART_BUY_CHALLENGE':
          return gameService.submitSmartBuyAnswer(gameId, NO_ANSWER);
        case 'CARD_MATH_CHALLENGE':
          return gameService.submitCardAnswer(gameId, NO_ANSWER);
        case 'JAIL_CHALLENGE':
          return gameService.submitJailAnswer(gameId, NO_ANSWER);
        case 'BUY_DECISION':
          return advanced(gameService.skipBuy(gameId));
        case 'MATH_DUEL':
          return advanced(gameService.forceResolveDuel(gameId)?.state ?? null);
        case 'JAIL_DECISION':
          return advanced(gameService.waitInJail(gameId));
        case 'CARD_DRAW':
          return advanced(gameService.acknowledgeCard(gameId));
        case 'END_TURN':
          return advanced(gameService.endTurn(gameId));
        default:
          // RESOLVE_TILE is advanced by the server in the same transition loop.
          return null;
      }
    },

    // ---- Scoring ----

    getScores: (gameId: string): FinalScore[] | null => {
      const state = activeGames.get(gameId);
      if (!state) return null;
      return calculateFinalScores(state);
    },

    getMasteryReports: (gameId: string): MasteryReport[] | null => {
      const state = activeGames.get(gameId);
      if (!state) return null;
      // Only generate reports for human players
      return state.players
        .filter((p) => !p.isBot)
        .map((p) => generateMasteryReport(p));
    },

    /** Returns only the authenticated human player's private learning report. */
    getMasteryReportForPlayer: (gameId: string, dbPlayerId: string): MasteryReport | null => {
      const state = activeGames.get(gameId);
      const player = state?.players.find((candidate) =>
        candidate.playerId === dbPlayerId && !candidate.isBot
      );
      return player ? generateMasteryReport(player) : null;
    },
  };

  return gameService;
}

export type GameService = ReturnType<typeof createGameService>;
