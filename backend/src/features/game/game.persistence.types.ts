import type { GameState, MathChallenge, PlayerState } from './game.types';
import type { SpeedHistorySample, SpeedSample } from './engine/speed';
import type { LadderState, SkillLadderRecord } from '../../bkt/ladder';

export interface PlayerPriors {
  /** skillName → stored P(L). */
  mastery: Record<string, number>;
  /** skillName → lifetime independent answers, excluding hints and timeouts. */
  attempts: Record<string, number>;
  /** A study snapshot only: the training-round answer times (the Speed Duel's starting point). */
  responseTimesMs?: number[];
  /**
   * Ladder levels (bkt/ladder.ts), rebuilt from the last saved ladder attempt of
   * each skill. Where present, `mastery` and `attempts` are the current level's.
   */
  ladder?: LadderState;
}

/** One duellist's Speed Duel outcome, saved with their answer. */
export interface SpeedDuelRecord {
  /** This player's usual time for the question, fixed as the duel started. */
  usualMs: number;
  /** Answer time ÷ usual time; null when time ran out. */
  ratio: number | null;
  coins: number;
  result: 'WON' | 'LOST' | 'DRAW';
}

export interface AttemptRecord {
  /** Who answered. Only the identity is needed, so a training answer has no seat. */
  player: Pick<PlayerState, 'playerId' | 'isBot' | 'autopilot'>;
  /** The `Game.id` this attempt belongs to (see `GameState.dbGameId`); null for a training question. */
  dbGameId: string | null;
  challenge: MathChallenge;
  selectedIndex: number | null;
  timeMs: number;
  previousMastery: number;
  newMastery: number;
  isCorrect: boolean;
  /** A Speed Duel answer only. */
  speedDuel?: SpeedDuelRecord;
  /**
   * Ladder questions only: the player's whole ladder for this skill after the
   * answer, saved inside the attempt's question data (no table change).
   */
  ladderAfter?: SkillLadderRecord;
}

/** A group-mate a shadow bot can copy: their code and training-round snapshot. */
export interface ShadowSource {
  participantCode: string;
  priors: PlayerPriors;
  responseTimesMs: number[];
}

/** Persistence supplied by the hosting runtime; recording is synchronous into its queue/outbox. */
export interface GamePersistencePort {
  loadMasteryPriorsAfterWrites(playerIds: string[]): Promise<Map<string, PlayerPriors>>;
  /**
   * The training-round snapshot of each pupil, for a study game. A pupil with
   * no snapshot is left out of the map. Absent in runtimes with no study data.
   */
  loadStudySnapshots?(playerIds: string[]): Promise<Map<string, PlayerPriors>>;
  /**
   * The training snapshots of a group's other members, ordered by participant
   * code, for the shadow bots of a single-player study game.
   */
  loadShadowSources?(groupCode: string, excludePlayerIds: string[]): Promise<ShadowSource[]>;
  /**
   * Every earlier study pupil's unhinted, in-time in-game answers with their
   * training times, for the Speed Duel's class factor. Absent in runtimes with
   * no study data (the factor then stays at 1).
   */
  loadSpeedSamples?(): Promise<SpeedSample[]>;
  /**
   * Each player's most recent unhinted, in-time answers (up to 30), for their
   * Speed Duel starting point in free play. Players with none are left out.
   */
  loadSpeedHistory?(playerIds: string[]): Promise<Map<string, SpeedHistorySample[]>>;
  newGameId(): string;
  recordAttempt(record: AttemptRecord): void;
}

/** A room-owned store. Different room runtimes never share live state. */
export interface GameStateStore {
  get(gameId: string): GameState | undefined;
  set(gameId: string, state: GameState): unknown;
  delete(gameId: string): unknown;
  values(): Iterable<GameState>;
}
