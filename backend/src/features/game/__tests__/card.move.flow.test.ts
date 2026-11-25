import { initializeGameState } from '../game.engine';
import { CHALLENGE_CARDS } from '../card.deck';
import { TOTAL_TILES } from '../game.constants';
import { gameService } from '../../../test/game.service';
import { registerGameHandlers } from '../../../test/socket.runtime';
import { makeServer, makeSocket } from '../../../sockets/__tests__/socket.harness';

// "Undur!" used to resolve the new space at once: a duel opened on every screen
// before the token had visibly moved back.
describe('a Challenge Card move through the live game flow', () => {
  let gameId: string;
  let gameNumber = 0;
  const players = [
    { id: 'seat-1', playerId: 'account-1', name: 'Aina', color: '#6366f1', order: 0 },
    { id: 'seat-2', playerId: 'account-2', name: 'Ben', color: '#f59e0b', order: 1 },
  ];

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(1_700_000_000_000);
    gameId = `game_card-move-${gameNumber++}`;
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    gameService.removeGame(gameId);
  });

  /** Aina has drawn "Undur!" on a card space two steps past Ben's property. */
  function drewUndurBehindBensProperty() {
    const state = initializeGameState(gameId, players);
    const cardTile = state.tiles.findIndex((tile, index) => tile.type === 'CHALLENGE_CARD'
      && state.tiles[(index - 2 + TOTAL_TILES) % TOTAL_TILES].type === 'PROPERTY');
    expect(cardTile).toBeGreaterThanOrEqual(0);
    const propertyTile = (cardTile - 2 + TOTAL_TILES) % TOTAL_TILES;
    const undur = CHALLENGE_CARDS.find((card) => card.effect.type === 'MOVE_BACKWARD')!;
    gameService.replaceState(gameId, {
      ...state,
      turnPhase: 'CARD_DRAW',
      players: state.players.map((player, index) => index === 0 ? { ...player, position: cardTile } : player),
      properties: state.properties.map((property) => property.tileIndex === propertyTile
        ? { ...property, ownerId: 'seat-2' }
        : property),
      pendingTileEvent: { type: 'CHALLENGE_CARD', tileIndex: cardTile, tileName: 'Challenge Card', card: undur, cardPending: true },
    });
    return propertyTile;
  }

  it('waits for every screen to show the move before the duel starts', async () => {
    const propertyTile = drewUndurBehindBensProperty();
    const aina = makeSocket({ player: { id: 'account-1' }, gameId });
    const ben = makeSocket({ player: { id: 'account-2' }, gameId });
    const io = makeServer([aina, ben], gameId);
    registerGameHandlers(io, aina);
    registerGameHandlers(io, ben);

    await aina.trigger('game:card-ack', { gameId });

    const moving = gameService.getGameSync(gameId)!;
    expect(moving.turnPhase).toBe('MOVING');
    expect(moving.players[0].position).toBe(propertyTile);
    expect(moving.duelState).toBeNull();
    expect(io.roomEmitter.emit).toHaveBeenCalledWith('game:state', {
      state: expect.objectContaining({ turnPhase: 'MOVING', cardMove: true }),
    });

    await aina.trigger('game:movement-complete', { gameId, diceRollId: moving.diceRollId });
    expect(gameService.getGameSync(gameId)!.turnPhase).toBe('MOVING');

    await ben.trigger('game:movement-complete', { gameId, diceRollId: moving.diceRollId });
    const duel = gameService.getGameSync(gameId)!;
    expect(duel.turnPhase).toBe('MATH_DUEL');
    // Moved once, by the card: the acknowledgement does not roll the dice on.
    expect(duel.players[0].position).toBe(propertyTile);
    expect(duel.cardMove).toBe(false);
    expect(duel.duelState?.challenger.challenge.startedAt).toBe(Date.now());
  });

  it('continues on the movement fallback if a screen never answers', async () => {
    const propertyTile = drewUndurBehindBensProperty();
    const aina = makeSocket({ player: { id: 'account-1' }, gameId });
    const ben = makeSocket({ player: { id: 'account-2' }, gameId });
    const io = makeServer([aina, ben], gameId);
    registerGameHandlers(io, aina);
    registerGameHandlers(io, ben);

    await aina.trigger('game:card-ack', { gameId });
    await jest.advanceTimersByTimeAsync(12_000);

    const duel = gameService.getGameSync(gameId)!;
    expect(duel.turnPhase).toBe('MATH_DUEL');
    expect(duel.players[0].position).toBe(propertyTile);
  });
});
