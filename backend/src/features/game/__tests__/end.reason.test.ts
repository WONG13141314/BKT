// Why a game stopped, and what name is saved for a seat (plan #3, #6).

import { endTurn, initializeGameState } from '../game.engine';
import { gameEndReason, savedSeatName } from '../game.persistence.shared';
import { CLOCK_CAP_MINUTES } from '../game.constants';
import type { GameState } from '../game.types';

const PLAYERS = [
  { id: 'p1', playerId: 'u1', name: 'Alice', color: '#6366f1', order: 0 },
  { id: 'p2', playerId: 'u2', name: 'Bob', color: '#f59e0b', order: 1 },
];

/** A game where the last player of a round is about to end their turn. */
function lastSeatEndingTurn(overrides: Partial<GameState> = {}): GameState {
  return { ...initializeGameState('game_END', PLAYERS), currentPlayerIndex: 1, turnPhase: 'END_TURN', ...overrides };
}

describe('why a game ended', () => {
  it('is FINISHED when the last round has been played', () => {
    const start = lastSeatEndingTurn();
    const finished = endTurn({ ...start, round: start.maxRounds });

    expect(finished.phase).toBe('FINISHED');
    expect(finished.endReason).toBe('FINISHED');
    expect(gameEndReason(finished)).toBe('FINISHED');
  });

  it('is FINISHED when only one player is left', () => {
    const start = lastSeatEndingTurn();
    const finished = endTurn({
      ...start,
      players: start.players.map((player, index) => (index === 0 ? { ...player, isBankrupt: true } : player)),
    });

    expect(finished.phase).toBe('FINISHED');
    expect(finished.endReason).toBe('FINISHED');
  });

  it('is TIME_UP when the clock stops the game before the last round', () => {
    const longAgo = Date.now() - (CLOCK_CAP_MINUTES + 1) * 60_000;
    const finished = endTurn(lastSeatEndingTurn({ round: 3, gameStartTime: longAgo }));

    expect(finished.phase).toBe('FINISHED');
    expect(finished.round).toBeLessThan(finished.maxRounds);
    expect(finished.endReason).toBe('TIME_UP');
    expect(gameEndReason(finished)).toBe('TIME_UP');
  });

  it('has no reason while the game is still being played', () => {
    const playing = endTurn(lastSeatEndingTurn({ round: 3 }));

    expect(playing.phase).toBe('PLAYING');
    expect(playing.endReason).toBeUndefined();
  });

  it('is DISCONNECTED when no pupil was there at the end', () => {
    const start = lastSeatEndingTurn();
    const finished = endTurn({ ...start, round: start.maxRounds });
    const everyoneAway = { ...finished, players: finished.players.map((player) => ({ ...player, autopilot: true })) };
    const oneAway = {
      ...finished,
      players: finished.players.map((player, index) => (index === 0 ? { ...player, autopilot: true } : player)),
    };

    expect(gameEndReason(everyoneAway)).toBe('DISCONNECTED');
    // Someone finished the game, so it counts; the away seat is marked on its own row.
    expect(gameEndReason(oneAway)).toBe('FINISHED');
  });

  it('ignores bots when deciding whether anyone was there', () => {
    const start = initializeGameState('game_SOLO', [
      PLAYERS[0], { ...PLAYERS[1], isBot: true },
    ]);
    const finished: GameState = { ...start, phase: 'FINISHED', endReason: 'FINISHED' };
    const pupilAway = {
      ...finished,
      players: finished.players.map((player) => (player.isBot ? player : { ...player, autopilot: true })),
    };

    expect(gameEndReason(finished)).toBe('FINISHED');
    expect(gameEndReason(pupilAway)).toBe('DISCONNECTED');
  });

  it('treats a game saved before this field existed as FINISHED', () => {
    const old: GameState = { ...initializeGameState('game_OLD', PLAYERS), phase: 'FINISHED' };
    expect(old.endReason).toBeUndefined();
    expect(gameEndReason(old)).toBe('FINISHED');
  });
});

describe('the name saved for a seat', () => {
  it('saves a study participant by code, never by the name they typed', () => {
    const state = initializeGameState('game_STUDY', [
      { ...PLAYERS[0], name: 'Aina', participantCode: 'P012' }, PLAYERS[1],
    ], 'db-game', { mode: 'MULTI', groupCode: 'G01', groupSize: 4, session: 1, orderPosition: 1 });

    expect(state.study?.mode).toBe('MULTI');
    expect(state.players[0].name).toBe('Aina');
    expect(savedSeatName(state.players[0])).toBe('P012');
    // A normal player keeps the name on their profile.
    expect(savedSeatName(state.players[1])).toBe('Bob');
  });

  it('leaves a normal game without study settings', () => {
    const state = initializeGameState('game_NORMAL', PLAYERS);
    expect(state).not.toHaveProperty('study');
    expect(state.players[0]).not.toHaveProperty('participantCode');
  });
});
