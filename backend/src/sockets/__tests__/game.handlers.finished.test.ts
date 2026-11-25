import { gameService } from '../../test/game.service';
import { registerGameHandlers } from '../../test/socket.runtime';
import { makeFinishedFixture } from '../../test/game.fixtures';
import { makeServer, makeSocket } from './socket.harness';

describe('finished-game reconnect', () => {
  afterEach(() => jest.restoreAllMocks());

  it('restores public state and only the reconnecting learner report', async () => {
    const { state, scores, report } = makeFinishedFixture();
    gameService.replaceState(state.id, state);
    jest.spyOn(gameService, 'getScores').mockReturnValue(scores);
    jest.spyOn(gameService, 'getMasteryReports').mockReturnValue([report]);
    const socket = makeSocket({ player: { id: 'db-player-1' } });
    const io = makeServer([socket], state.id);
    registerGameHandlers(io, socket);

    await socket.trigger('game:request-state', { gameId: state.id });

    expect(socket.emit).toHaveBeenCalledWith('game:finished', {
      scores,
      masteryReport: report,
    });
  });

  it('ignores build and end-turn commands once the game is over', async () => {
    // A finished game still reads END_TURN, with the last player as the active seat.
    const base = makeFinishedFixture().state;
    const group = base.tiles.find((tile) => tile.type === 'PROPERTY' && tile.colorGroup)!.colorGroup!;
    const owned = base.tiles.filter((tile) => tile.colorGroup === group).map((tile) => tile.index);
    const state = {
      ...base,
      id: 'game_OVER',
      turnPhase: 'END_TURN' as const,
      players: base.players.map((seat, index) => index === 0
        ? { ...seat, properties: owned, hasLevelUpToken: true } : seat),
      properties: base.properties.map((property) => owned.includes(property.tileIndex)
        ? { ...property, ownerId: base.players[0].id } : property),
    };
    gameService.replaceState(state.id, state);
    const saved = structuredClone(gameService.getGameSync(state.id));
    const socket = makeSocket({ player: { id: 'db-player-1' }, gameId: state.id });
    const io = makeServer([socket], state.id);
    registerGameHandlers(io, socket);

    await socket.trigger('game:build-house', { gameId: state.id, tileIndex: owned[0] });
    await socket.trigger('game:end-turn', { gameId: state.id });

    expect(gameService.getGameSync(state.id)).toEqual(saved);
    expect(socket.emit).not.toHaveBeenCalledWith('game:finished', expect.anything());
    expect(io.roomEmitter.emit).not.toHaveBeenCalled();
    gameService.removeGame(state.id);
  });
});
