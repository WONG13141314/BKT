import { RoomManager } from '../lobby.manager';
import { createLobbyHandlersRuntime, readStudyRequest, seatName } from '../lobby.handlers.runtime';
import { SocketPresence } from '../presence.manager';
import { gameService } from '../../test/game.service';
import { createGameService, GameStartError } from '../../features/game/game.runtime';
import { INITIAL_MASTERY } from '../../bkt/bkt.defaults';
import type { StudySettings } from '../../features/study/study';
import type { GameState } from '../../features/game/game.types';
import { makeServer, makeSocket } from './socket.harness';

const study = (overrides: Partial<StudySettings> = {}): StudySettings => ({
  mode: 'MULTI', groupCode: 'G03', groupSize: 4, session: 1, orderPosition: 1, ...overrides,
});

describe('study rooms', () => {
  describe('opening a room', () => {
    it('leaves a normal room exactly as before', () => {
      const rooms = new RoomManager();
      const room = rooms.createRoom('host', 'Host', 'ship');

      expect(room.study).toBeUndefined();
      expect(room.maxPlayers).toBe(4);
      expect(rooms.serializeRoom(room)).not.toHaveProperty('study');
      expect(room.players.get('host')).not.toHaveProperty('participantCode');
    });

    it('lets a study participant open a room sized for the group', () => {
      const rooms = new RoomManager();
      const room = rooms.createRoom('p1', 'Aina', 'ship', { study: study({ groupSize: 3 }), participantCode: 'P001' });

      expect(room.study).toEqual(study({ groupSize: 3 }));
      expect(room.maxPlayers).toBe(3);
      expect(room.players.get('p1')).toMatchObject({ name: 'Aina', participantCode: 'P001' });
      expect(rooms.serializeRoom(room).study).toEqual(study({ groupSize: 3 }));
    });

    it('refuses a study room from someone who is not in the study', () => {
      const rooms = new RoomManager();
      expect(() => rooms.createRoom('guest', 'Guest', 'ship', { study: study() }))
        .toThrow('Only study participants can open a study room.');
    });

    it('keeps the study settings when the room is saved and restored', () => {
      const rooms = new RoomManager();
      const room = rooms.createRoom('p1', 'Aina', 'ship', { study: study(), participantCode: 'P001' });
      const restored = new RoomManager();
      restored.restore(rooms.snapshot());

      expect(restored.getRoom(room.code)?.study).toEqual(study());
      expect(restored.getRoom(room.code)?.players.get('p1')?.participantCode).toBe('P001');
    });
  });

  describe('classmates mode (MULTI)', () => {
    function groupRoom(groupSize: 3 | 4 = 4) {
      const rooms = new RoomManager();
      const room = rooms.createRoom('p1', 'Aina', 'ship', { study: study({ groupSize }), participantCode: 'P001' });
      return { rooms, room };
    }

    it('seats study participants only', () => {
      const { rooms, room } = groupRoom();
      expect(rooms.joinRoom(room.code, 'guest', 'Guest', 'boot').error)
        .toBe('This room is for the study. Ask your teacher for help.');
      expect(rooms.joinRoom(room.code, 'p2', 'Ben', 'boot', { participantCode: 'P002' }).room).not.toBeNull();
      expect(room.players.get('p2')).toMatchObject({ name: 'Ben', participantCode: 'P002' });
    });

    it('has no computer players', () => {
      const { rooms, room } = groupRoom();
      expect(rooms.addBot(room.code, 'p1').error).toBe('A classmates study game has no computer players.');
    });

    it('starts only when the whole group is in and ready', () => {
      const { rooms, room } = groupRoom(3);
      rooms.joinRoom(room.code, 'p2', 'Ben', 'boot', { participantCode: 'P002' });
      rooms.toggleReady('p2');
      // Two of three: a normal room could start here, a study room cannot.
      expect(rooms.startProblem(room.code)).toBe('This game needs all 3 pupils in the group.');
      expect(rooms.canStartGame(room.code)).toBe(false);

      rooms.joinRoom(room.code, 'p3', 'Chen', 'cat', { participantCode: 'P003' });
      expect(rooms.startProblem(room.code)).toBe('Everyone must be ready first.');
      rooms.toggleReady('p3');
      expect(rooms.startProblem(room.code)).toBeNull();
      expect(rooms.canStartGame(room.code)).toBe(true);
    });

    it('is full at the size of the group', () => {
      const { rooms, room } = groupRoom(3);
      rooms.joinRoom(room.code, 'p2', 'Ben', 'boot', { participantCode: 'P002' });
      rooms.joinRoom(room.code, 'p3', 'Chen', 'cat', { participantCode: 'P003' });
      expect(rooms.joinRoom(room.code, 'p4', 'Devi', 'dog', { participantCode: 'P004' }).error)
        .toBe('This group is full.');
    });
  });

  describe('single-player mode (SOLO)', () => {
    function soloRoom(groupSize: 3 | 4 = 4) {
      const rooms = new RoomManager();
      const room = rooms.createRoom('p1', 'Aina', 'ship', {
        study: study({ mode: 'SOLO', groupSize }), participantCode: 'P001',
      });
      return { rooms, room };
    }

    it('lets no second pupil in', () => {
      const { rooms, room } = soloRoom();
      expect(rooms.joinRoom(room.code, 'p2', 'Ben', 'boot', { participantCode: 'P002' }).error)
        .toBe('This is a single-player study game.');
    });

    it('starts only with as many bots as the pupil has group-mates', () => {
      const { rooms, room } = soloRoom(4);
      expect(rooms.startProblem(room.code)).toBe('This game needs 3 computer players.');
      rooms.addBot(room.code, 'p1');
      rooms.addBot(room.code, 'p1');
      // One pupil and two bots would start a normal room.
      expect(rooms.canStartGame(room.code)).toBe(false);
      rooms.addBot(room.code, 'p1');
      expect(rooms.startProblem(room.code)).toBeNull();
      expect(rooms.addBot(room.code, 'p1').error).toBe('This game has all its computer players.');
    });

    it('uses two bots for a group of three', () => {
      const { rooms, room } = soloRoom(3);
      rooms.addBot(room.code, 'p1');
      rooms.addBot(room.code, 'p1');
      expect(rooms.startProblem(room.code)).toBeNull();
    });
  });

  describe('normal rooms still start as before', () => {
    it('needs two players and every human ready', () => {
      const rooms = new RoomManager();
      const room = rooms.createRoom('host', 'Host', 'ship');
      const waiting = 'Need at least 2 players (human or bot) and all humans must be ready.';
      expect(rooms.startProblem(room.code)).toBe(waiting);
      rooms.joinRoom(room.code, 'guest', 'Guest', 'boot');
      expect(rooms.startProblem(room.code)).toBe(waiting);
      rooms.toggleReady('guest');
      expect(rooms.startProblem(room.code)).toBeNull();
    });
  });

  describe('who may ask for a study room', () => {
    const participant = { displayName: 'P001', participantCode: 'P001' };
    const guest = { displayName: 'Hana', participantCode: null };

    it('treats a request with no study settings as a normal room', () => {
      expect(readStudyRequest(guest, undefined)).toEqual({});
      expect(readStudyRequest(participant, null)).toEqual({});
    });

    it('refuses study settings from a normal profile or in the wrong shape', () => {
      expect(readStudyRequest(guest, study()).error).toBe('Only study participants can open a study room.');
      expect(readStudyRequest(participant, { mode: 'SOLO' }).error)
        .toBe('This study game is not set up correctly. Ask your teacher for help.');
      expect(readStudyRequest(participant, study())).toEqual({ study: study() });
    });

    it('shows a typed name for a participant and the saved name for everyone else', () => {
      expect(seatName(participant, 'Aina')).toBe('Aina');
      expect(seatName(participant, undefined)).toBe('P001');
      // A normal profile cannot rename itself by sending a nickname.
      expect(seatName(guest, 'Someone else')).toBe('Hana');
    });
  });

  describe('where a game takes its starting estimates from', () => {
    const SEATS = [
      { id: 'a', playerId: 'pupil-a', name: 'Aina', color: '#6366f1', order: 0, participantCode: 'P001' },
      { id: 'b', playerId: 'bot_1', name: 'Bot Ali', color: '#f59e0b', order: 1, isBot: true },
    ];
    const snapshot = {
      mastery: { Addition: 0.9, Subtraction: 0.4, Multiplication: 0.2, Division: 0.1 },
      attempts: { Addition: 3, Subtraction: 3, Multiplication: 3, Division: 2 },
    };

    function service(snapshots: Map<string, typeof snapshot>) {
      const latest = jest.fn(async () => new Map([
        ['pupil-a', { mastery: { Addition: 0.33 }, attempts: { Addition: 40 } }],
      ]));
      const fromSnapshot = jest.fn(async () => snapshots);
      const games = createGameService({ persistence: {
        loadMasteryPriorsAfterWrites: latest, loadStudySnapshots: fromSnapshot,
        newGameId: () => 'db-game', recordAttempt: () => {},
      } });
      return { games, latest, fromSnapshot };
    }

    it('starts a study game from the training snapshot, not the latest mastery', async () => {
      const { games, latest, fromSnapshot } = service(new Map([['pupil-a', snapshot]]));

      const state = await games.createGame('game_STUDY1', SEATS, study({ mode: 'SOLO', groupSize: 3 }));
      const pupil = state.players.find((seat) => !seat.isBot)!;

      expect(fromSnapshot).toHaveBeenCalledWith(['pupil-a']);
      expect(latest).not.toHaveBeenCalled();
      expect(pupil.masteryStates).toEqual(snapshot.mastery);
      expect(pupil.skillAttempts).toEqual(snapshot.attempts);
    });

    it('starts both of a pupil’s games from the same estimates', async () => {
      const { games } = service(new Map([['pupil-a', snapshot]]));

      const first = await games.createGame('game_STUDY1', SEATS, study({ orderPosition: 1 }));
      const second = await games.createGame('game_STUDY2', SEATS, study({ orderPosition: 2 }));

      expect(second.players[0].masteryStates).toEqual(first.players[0].masteryStates);
      expect(second.players[0].skillAttempts).toEqual(first.players[0].skillAttempts);
    });

    it('will not start a study game for a pupil with no snapshot', async () => {
      const { games } = service(new Map());

      await expect(games.createGame('game_STUDY1', SEATS, study())).rejects.toThrow(GameStartError);
      await expect(games.createGame('game_STUDY1', SEATS, study()))
        .rejects.toThrow('Everyone must finish the training round first.');
      expect(games.getGameSync('game_STUDY1')).toBeNull();
    });

    it('still starts a normal game from the latest mastery', async () => {
      const { games, latest, fromSnapshot } = service(new Map([['pupil-a', snapshot]]));

      const state = await games.createGame('game_NORMAL', SEATS);

      expect(latest).toHaveBeenCalledWith(['pupil-a']);
      expect(fromSnapshot).not.toHaveBeenCalled();
      expect(state.players[0].masteryStates.Addition).toBe(0.33);
      expect(state.players[0].masteryStates.Division).toBe(INITIAL_MASTERY);
    });
  });

  describe('starting a study game', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    function runtime() {
      const roomManager = new RoomManager();
      const recordGameStart = jest.fn<void, [GameState]>();
      const lobby = createLobbyHandlersRuntime({
        gameService, roomManager, publishGameStart: jest.fn(), recordGameStart, fixedTurnOrder: true,
      });
      return { roomManager, recordGameStart, lobby };
    }

    it('carries the settings and the codes into the game, and puts the start on record', async () => {
      const { roomManager, recordGameStart, lobby } = runtime();
      const pupil = makeSocket({ player: { id: 'pupil-1', displayName: 'P001', avatar: 'ship', participantCode: 'P001' } });
      const presence = new SocketPresence();
      presence.connect('pupil-1', pupil.id);
      lobby.register(makeServer([pupil]), pupil, presence);

      await pupil.trigger('room:create', { study: study({ mode: 'SOLO', groupSize: 3 }), nickname: 'Aina' });
      const room = roomManager.getRoomForPlayer('pupil-1')!;
      expect(room.study?.mode).toBe('SOLO');
      expect(room.players.get('pupil-1')?.name).toBe('Aina');

      // Not enough bots yet: the start is refused with the reason.
      await pupil.trigger('room:start');
      expect(pupil.emit).toHaveBeenCalledWith('room:error', { message: 'This game needs 2 computer players.' });
      expect(recordGameStart).not.toHaveBeenCalled();

      await pupil.trigger('room:add-bot', {});
      await pupil.trigger('room:add-bot', {});
      await pupil.trigger('room:start');

      const state = gameService.getGameSync(`game_${room.code}`)!;
      expect(state.study).toEqual(study({ mode: 'SOLO', groupSize: 3 }));
      expect(state.players).toHaveLength(3);
      const seat = state.players.find((player) => !player.isBot)!;
      // The screen shows the typed name; the code travels with the seat for saving.
      expect(seat).toMatchObject({ name: 'Aina', participantCode: 'P001' });
      expect(recordGameStart).toHaveBeenCalledTimes(1);
      expect(recordGameStart.mock.calls[0][0].dbGameId).toBe(state.dbGameId);

      gameService.removeGame(state.id);
    });

    it('refuses study settings from a profile that is not in the study', async () => {
      const { roomManager, lobby } = runtime();
      const guest = makeSocket({ player: { id: 'guest-1', displayName: 'Hana', avatar: 'ship' } });
      lobby.register(makeServer([guest]), guest, new SocketPresence());

      await guest.trigger('room:create', { study: study() });

      expect(guest.emit).toHaveBeenCalledWith('room:error', { message: 'Only study participants can open a study room.' });
      expect(roomManager.getRoomForPlayer('guest-1')).toBeNull();
    });

    it('tells the pupil why the game cannot start when training is not finished', async () => {
      const roomManager = new RoomManager();
      const service = createGameService({ persistence: {
        loadMasteryPriorsAfterWrites: async () => new Map(),
        loadStudySnapshots: async () => new Map(),
        newGameId: () => 'db-game',
        recordAttempt: () => {},
      } });
      const lobby = createLobbyHandlersRuntime({ gameService: service, roomManager, publishGameStart: jest.fn() });
      const pupil = makeSocket({ player: { id: 'pupil-9', displayName: 'P009', avatar: 'ship', participantCode: 'P009' } });
      const presence = new SocketPresence();
      presence.connect('pupil-9', pupil.id);
      lobby.register(makeServer([pupil]), pupil, presence);

      await pupil.trigger('room:create', { study: study({ mode: 'SOLO', groupSize: 3 }) });
      await pupil.trigger('room:add-bot', {});
      await pupil.trigger('room:add-bot', {});
      await pupil.trigger('room:start');

      expect(pupil.emit).toHaveBeenCalledWith('room:error', { message: 'Everyone must finish the training round first.' });
      // The room is open again, so the game can start once training is done.
      expect(roomManager.getRoomForPlayer('pupil-9')?.status).toBe('waiting');
    });

    it('records the start of a normal game too', async () => {
      const { roomManager, recordGameStart, lobby } = runtime();
      const host = makeSocket({ player: { id: 'host-1', displayName: 'Host', avatar: 'ship' } });
      const presence = new SocketPresence();
      presence.connect('host-1', host.id);
      lobby.register(makeServer([host]), host, presence);

      await host.trigger('room:create');
      await host.trigger('room:add-bot', {});
      await host.trigger('room:start');

      const room = roomManager.getRoomForPlayer('host-1')!;
      const state = gameService.getGameSync(`game_${room.code}`)!;
      expect(state.study).toBeUndefined();
      expect(recordGameStart).toHaveBeenCalledTimes(1);

      gameService.removeGame(state.id);
    });
  });
});
