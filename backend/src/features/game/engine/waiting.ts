// Waiting-time logging (study plan #12).
//
// A pupil is active during their own turn and in any duel they are part of,
// and waiting at every other moment of play. The server keeps a clock per pupil
// and, when the game ends, stores the total and the longest single wait. Both
// help interpret the engagement comparison (RQ2); they are reported, not used
// as a control variable.
//
// The clock only runs while the game is in play: not during the opening banner,
// not after the end, not while a bot plays an away pupil's seat, and not once a
// pupil is bankrupt. Bots have no clock.

import type { GameState, PlayerState, WaitingClock } from '../game.types';

/**
 * Play has begun: the opening is over (`null`). Before it has even been set
 * (`undefined`) the first roll has not happened, unless the game was saved by
 * a release that had no opening.
 */
function inPlay(state: GameState): boolean {
  if (state.phase !== 'PLAYING') return false;
  return state.opening === null || (state.opening === undefined && state.diceRollId !== 0);
}

/** A pupil whose time is being measured right now. */
function isTimed(state: GameState, player: PlayerState): boolean {
  return inPlay(state) && !player.isBot && !player.autopilot && !player.isBankrupt;
}

/** Their own turn, or a duel they are part of (including its reveal). */
export function isActive(state: GameState, player: PlayerState): boolean {
  if (state.players[state.currentPlayerIndex]?.id === player.id) return true;
  const duel = state.duelState;
  return duel !== null && (duel.challenger.playerId === player.id || duel.owner.playerId === player.id);
}

function closed(clock: WaitingClock, now: number): WaitingClock {
  if (clock.since === null) return clock;
  const wait = Math.max(0, now - clock.since);
  return { totalMs: clock.totalMs + wait, longestMs: Math.max(clock.longestMs, wait), since: null };
}

/**
 * Bring every pupil's clock up to date with the state as it is at `now`. Call it
 * after each change to the game. Returns the same state when nothing changed.
 */
export function trackWaiting(state: GameState, now: number): GameState {
  // A finished game keeps its clocks as they were; `waitingTotals` closes them.
  if (!inPlay(state)) return state;
  let changed = false;
  const players = state.players.map((player) => {
    if (player.isBot) return player;
    const clock = player.waiting ?? { totalMs: 0, longestMs: 0, since: null };
    const next = isTimed(state, player) && !isActive(state, player)
      ? (clock.since === null ? { ...clock, since: now } : clock)
      : closed(clock, now);
    if (next === player.waiting) return player;
    changed = true;
    return { ...player, waiting: next };
  });
  return changed ? { ...state, players } : state;
}

/**
 * What is saved for one seat when the game ends at `endedAt`: an open wait is
 * closed at that moment. Null for bots, and for a pupil whose game started
 * before waiting was measured.
 */
export function waitingTotals(player: PlayerState, endedAt: number): { totalMs: number; longestMs: number } | null {
  if (player.isBot || !player.waiting) return null;
  const { totalMs, longestMs } = closed(player.waiting, endedAt);
  return { totalMs: Math.round(totalMs), longestMs: Math.round(longestMs) };
}
