// Bots build houses on a full colour set, as pupils can, so a computer opponent
// can raise its rents the same way a classmate can.
import { initializeGameState } from '../game.engine';
import { BOT_BUILD_RESERVE, botBuildTarget, executeBotStep, getBotActionDelay } from '../bot.engine';
import { BOARD_TILES, getLevelUpCost } from '../board.config';
import type { GameState } from '../game.types';

/** A colour group's spaces, cheapest house first. */
const groups = Object.values(BOARD_TILES.reduce<Record<string, number[]>>((all, tile) => {
  if (tile.type === 'PROPERTY' && tile.colorGroup) (all[tile.colorGroup] ??= []).push(tile.index);
  return all;
}, {}));
const [set] = groups;
const cheapest = [...set].sort((a, b) => getLevelUpCost(BOARD_TILES[a]) - getLevelUpCost(BOARD_TILES[b]))[0];

/** The bot's turn has reached End Turn, owning `owned` with `money` in hand. */
function botEndTurn(owned: number[], money: number, extra: Partial<GameState['players'][number]> = {}): GameState {
  const state = initializeGameState('game_BUILD', [
    { id: 'bot', playerId: 'bot_1', name: 'Bot Ali', color: '#f59e0b', order: 0, isBot: true },
    { id: 'pupil', playerId: 'pupil-1', name: 'Aina', color: '#6366f1', order: 1 },
  ]);
  return {
    ...state,
    turnPhase: 'END_TURN',
    players: state.players.map((p) => p.id === 'bot' ? { ...p, properties: owned, money, ...extra } : p),
    properties: state.properties.map((p) => owned.includes(p.tileIndex) ? { ...p, ownerId: 'bot' } : p),
  };
}

describe('a bot building houses', () => {
  it('builds on its cheapest full-set space, keeps the house in view, then ends its turn', () => {
    const cost = getLevelUpCost(BOARD_TILES[cheapest]);
    const first = executeBotStep(botEndTurn(set, 1000))!;
    expect(first.action).toBe('build_house');
    expect(first.state.properties.find((p) => p.tileIndex === cheapest)!.isLeveledUp).toBe(true);
    expect(first.state.players[0].money).toBe(1000 - cost);
    expect(first.state.turnPhase).toBe('END_TURN');
    expect(getBotActionDelay(first.state)).toBe(1_200);

    // One house per step until none is left to build, then the turn ends.
    let state = first.state;
    for (let step = 0; step < set.length; step++) {
      const next = executeBotStep(state)!;
      state = next.state;
      if (next.action === 'end_turn') break;
      expect(next.action).toBe('build_house');
    }
    expect(state.properties.filter((p) => set.includes(p.tileIndex)).every((p) => p.isLeveledUp)).toBe(true);
    expect(state.currentPlayerIndex).toBe(1);
  });

  it(`keeps RM${BOT_BUILD_RESERVE} back, so a house never leaves it short of the next rent`, () => {
    const cost = getLevelUpCost(BOARD_TILES[cheapest]);
    expect(botBuildTarget(botEndTurn(set, cost + BOT_BUILD_RESERVE - 1))).toBeNull();
    expect(botBuildTarget(botEndTurn(set, cost + BOT_BUILD_RESERVE))).toBe(cheapest);
    expect(executeBotStep(botEndTurn(set, cost + BOT_BUILD_RESERVE - 1))!.action).toBe('end_turn');
  });

  it('uses a free-house token whatever its cash', () => {
    const step = executeBotStep(botEndTurn(set, 0, { hasLevelUpToken: true }))!;
    expect(step.action).toBe('build_house');
    expect(step.state.players[0].hasLevelUpToken).toBe(false);
    expect(step.state.players[0].money).toBe(0);
  });

  it('does not build without the whole colour set', () => {
    expect(botBuildTarget(botEndTurn(set.slice(1), 5000))).toBeNull();
    expect(executeBotStep(botEndTurn(set.slice(1), 5000))!.action).toBe('end_turn');
  });
});
