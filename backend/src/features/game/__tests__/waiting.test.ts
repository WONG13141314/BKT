// Waiting-time logging (plan #12): a pupil waits whenever someone else is
// playing, except during a duel they are part of.
import { createGameService } from '../game.runtime';
import { initializeGameState } from '../game.engine';
import { toPublicGameState } from '../game.public';
import { trackWaiting, waitingTotals, isActive } from '../engine/waiting';
import { makePrivateChallenge } from '../../../test/game.fixtures';
import type { DuelState, GameState } from '../game.types';

/** Three seats: two pupils and a bot, already past the opening banner. */
function playing(overrides: Partial<GameState> = {}): GameState {
  return {
    ...initializeGameState('game_WAIT', [
      { id: 'aina', playerId: 'pupil-1', name: 'Aina', color: '#6366f1', order: 0 },
      { id: 'ben', playerId: 'pupil-2', name: 'Ben', color: '#f59e0b', order: 1 },
      { id: 'bot', playerId: 'bot_1', name: 'Bot Ali', color: '#10b981', order: 2, isBot: true },
    ]),
    opening: null,
    ...overrides,
  };
}

const turnOf = (state: GameState, index: number): GameState => ({ ...state, currentPlayerIndex: index });

function duelBetween(challenger: string, owner: string): DuelState {
  const side = (playerId: string) => ({
    playerId, challenge: makePrivateChallenge({ context: 'MATH_DUEL' }), selectedIndex: null,
    isCorrect: null, timeMs: null, previousMastery: null, newMastery: null,
  });
  return { tileIndex: 1, tileName: 'Tile', rentAmount: 20, challenger: side(challenger), owner: side(owner), startedAt: 0, resolution: null };
}

const clock = (state: GameState, id: string) => state.players.find((p) => p.id === id)?.waiting;

describe('the waiting clock', () => {
  it('does not run before play begins or during the opening banner', () => {
    const notStarted = playing({ opening: undefined });
    expect(trackWaiting(notStarted, 1_000)).toBe(notStarted);

    const banner = playing({ opening: { readyPlayerIds: [], waitUntil: 5_000, beginsAt: 2_000 } });
    expect(trackWaiting(banner, 1_000)).toBe(banner);
  });

  it('runs for pupils whose turn it is not, and stops when their turn comes', () => {
    let state = trackWaiting(playing(), 1_000);
    expect(clock(state, 'aina')).toEqual({ totalMs: 0, longestMs: 0, since: null });
    expect(clock(state, 'ben')).toEqual({ totalMs: 0, longestMs: 0, since: 1_000 });

    state = trackWaiting(turnOf(state, 1), 7_000); // Aina's turn ends after 6 s.
    expect(clock(state, 'ben')).toEqual({ totalMs: 6_000, longestMs: 6_000, since: null });
    expect(clock(state, 'aina')).toEqual({ totalMs: 0, longestMs: 0, since: 7_000 });

    state = trackWaiting(turnOf(state, 2), 9_000); // The bot's turn: both pupils wait.
    state = trackWaiting(turnOf(state, 0), 13_000);
    expect(clock(state, 'aina')).toEqual({ totalMs: 6_000, longestMs: 6_000, since: null });
    expect(clock(state, 'ben')).toEqual({ totalMs: 6_000, longestMs: 6_000, since: 9_000 });
  });

  it('keeps the total and the longest single wait apart', () => {
    let state = trackWaiting(playing(), 0);
    state = trackWaiting(turnOf(state, 1), 10_000); // Ben waited 10 s.
    state = trackWaiting(turnOf(state, 0), 12_000);
    state = trackWaiting(turnOf(state, 1), 15_000); // and then 3 s.
    expect(clock(state, 'ben')).toEqual({ totalMs: 13_000, longestMs: 10_000, since: null });
  });

  it('treats a duel as active time for both duellists', () => {
    let state = trackWaiting(playing(), 0); // Aina's turn; Ben waits.
    const duel = duelBetween('aina', 'ben');
    expect(isActive({ ...state, duelState: duel }, state.players[1])).toBe(true);

    state = trackWaiting({ ...state, turnPhase: 'MATH_DUEL', duelState: duel }, 4_000);
    expect(clock(state, 'ben')).toEqual({ totalMs: 4_000, longestMs: 4_000, since: null });

    // Still active while the duel's result is on screen; waiting again once it is cleared.
    const resolution = {
      outcome: 'OWNER_WINS' as const, rentPaid: 20, landlordBonus: 0, challengerCorrect: false, ownerCorrect: true, headline: '',
    };
    state = trackWaiting({ ...state, turnPhase: 'END_TURN', duelState: { ...duel, resolution } }, 9_000);
    expect(clock(state, 'ben')?.since).toBeNull();
    state = trackWaiting({ ...state, duelState: null }, 11_000);
    expect(clock(state, 'ben')).toEqual({ totalMs: 4_000, longestMs: 4_000, since: 11_000 });
  });

  it('gives bots no clock', () => {
    const state = trackWaiting(playing(), 0);
    expect(clock(state, 'bot')).toBeUndefined();
    expect(waitingTotals(state.players[2], 5_000)).toBeNull();
  });

  it('pauses while a pupil is away and once they are bankrupt', () => {
    let state = trackWaiting(playing(), 0); // Ben waits from 0.
    state = trackWaiting({ ...state, players: state.players.map((p) => p.id === 'ben' ? { ...p, autopilot: true } : p) }, 5_000);
    expect(clock(state, 'ben')).toEqual({ totalMs: 5_000, longestMs: 5_000, since: null });

    // Away for 20 s: none of it counts. Back, and waiting again.
    state = trackWaiting({ ...state, players: state.players.map((p) => p.id === 'ben' ? { ...p, autopilot: false } : p) }, 25_000);
    expect(clock(state, 'ben')).toEqual({ totalMs: 5_000, longestMs: 5_000, since: 25_000 });

    state = trackWaiting({ ...state, players: state.players.map((p) => p.id === 'ben' ? { ...p, isBankrupt: true } : p) }, 27_000);
    expect(clock(state, 'ben')).toEqual({ totalMs: 7_000, longestMs: 5_000, since: null });
    state = trackWaiting(turnOf(state, 2), 40_000);
    expect(clock(state, 'ben')?.since).toBeNull();
  });

  it('returns the same state when nothing changes', () => {
    const state = trackWaiting(playing(), 0);
    expect(trackWaiting(state, 3_000)).toBe(state);
  });

  it('closes a wait still open when the game ends, and leaves finished games alone', () => {
    const state = trackWaiting(playing(), 2_000); // Ben waits from 2 s.
    const finished = { ...state, phase: 'FINISHED' as const };
    expect(trackWaiting(finished, 9_000)).toBe(finished);
    expect(waitingTotals(finished.players[1], 9_000)).toEqual({ totalMs: 7_000, longestMs: 7_000 });
    expect(waitingTotals(finished.players[0], 9_000)).toEqual({ totalMs: 0, longestMs: 0 });
    // A game started before waiting was measured has nothing to report.
    expect(waitingTotals(playing().players[0], 9_000)).toBeNull();
  });

  it('is never sent to a browser', () => {
    const state = trackWaiting(playing(), 0);
    const json = JSON.stringify(toPublicGameState(state));
    expect(json).not.toContain('waiting');
    expect(json).not.toContain('longestMs');
  });

  it('is updated for every game the service holds', () => {
    const service = createGameService({ persistence: {
      newGameId: () => 'db-game', loadMasteryPriorsAfterWrites: async () => new Map(), recordAttempt: () => {},
    } });
    service.replaceState('game_WAIT', playing());
    service.trackWaiting(1_000);
    expect(clock(service.getGameSync('game_WAIT')!, 'ben')?.since).toBe(1_000);
  });
});
