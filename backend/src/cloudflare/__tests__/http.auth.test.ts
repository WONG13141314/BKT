import { strFromU8, unzipSync } from 'fflate';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { handleApiRequest } from '../http';
import type { AuthDatabase } from '../auth';
import type { DatabasePlayer } from '../database';
import type { WorkerEnv } from '../types';

const env = {
  DATABASE_URL: 'postgresql://test:test@synthetic.invalid/test',
  JWT_SECRET: 'synthetic-secret-for-isolated-auth-tests',
  JWT_EXPIRES_IN: '90d',
} as WorkerEnv;

function databaseFixture(): { database: AuthDatabase; players: Map<string, DatabasePlayer> } {
  const players = new Map<string, DatabasePlayer>();
  const keys = new Map<string, string>();
  const database: AuthDatabase = {
    findPlayerById: jest.fn(async (id) => players.get(id) ?? null),
    findPlayerByUsername: jest.fn(async (username) =>
      [...players.values()].find((player) => player.username === username) ?? null),
    createGuest: jest.fn(async (displayName, avatar) => {
      const player: DatabasePlayer = {
        id: `synthetic-player-${players.size + 1}`, displayName, avatar,
        role: 'PLAYER', isClaimed: false, username: null, pinHash: null,
        participantCode: null, yearGroup: null,
      };
      players.set(player.id, player);
      return player;
    }),
    createParticipants: jest.fn(async (count, yearGroup) => Array.from({ length: count }, (_, index) => {
      const code = `P${String(players.size + 1).padStart(3, '0')}`;
      const card = { participantCode: code, accessKey: `KEY${index + 1}`, yearGroup };
      players.set(`synthetic-${code}`, {
        id: `synthetic-${code}`, displayName: code, avatar: 'tophat', role: 'PLAYER',
        isClaimed: false, username: null, pinHash: null, participantCode: code, yearGroup,
      });
      keys.set(code, card.accessKey);
      return card;
    })),
    saveFeedback: jest.fn(async (_playerId, feedback) => feedback.gameRef === 'db-game-1'),
    studyOverview: jest.fn(async () => ({ participants: [], groups: [] })),
    studyExportRows: jest.fn(async () => ({
      participants: [{ participantCode: 'P001', yearGroup: 5, groupCode: 'G01', trainingComplete: true, createdAt: '2026-11-25T01:00:00.000Z' }],
      groups: [], groupChanges: [], games: [], gamePlayers: [], attempts: [], snapshots: [], feedback: [],
    })),
    createGroups: jest.fn(async () => ['G01']),
    moveParticipant: jest.fn(async (_code, group) => group !== 'G99'),
    studyFacts: jest.fn(async () => null),
    saveStudyRoom: jest.fn(async () => {}),
    findParticipantByCode: jest.fn(async (code) => {
      const player = [...players.values()].find((candidate) => candidate.participantCode === code);
      return player ? { ...player, accessKey: keys.get(code) ?? null } : null;
    }),
    touchPlayer: jest.fn(async (id) => players.get(id) ?? null),
    claimPlayer: jest.fn(async (id, username, pinHash) => {
      const player = players.get(id);
      if (!player) return null;
      const updated = { ...player, username, pinHash, isClaimed: true };
      players.set(id, updated);
      return updated;
    }),
    updateProfile: jest.fn(async (id, data) => {
      const player = players.get(id);
      if (!player) return null;
      const updated = { ...player, ...data };
      players.set(id, updated);
      return updated;
    }),
  };
  return { database, players };
}

function request(path: string, method = 'GET', body?: unknown, token?: string): Request {
  return new Request(`https://synthetic.invalid${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe('study participants', () => {
  async function researcher(database: AuthDatabase, players: Map<string, DatabasePlayer>): Promise<string> {
    const admin = await database.createGuest('Researcher', 'car');
    players.set(admin.id, { ...admin, role: 'ADMIN' });
    return jwt.sign({ playerId: admin.id }, env.JWT_SECRET);
  }

  it('lets a researcher create participants and returns their cards', async () => {
    const { database, players } = databaseFixture();
    const token = await researcher(database, players);

    const response = await handleApiRequest(request(
      '/api/study/participants', 'POST', { count: 3, yearGroup: 5 }, token,
    ), env, database);

    expect(response.status).toBe(201);
    const { participants } = await response.json() as { participants: Array<Record<string, unknown>> };
    expect(participants).toHaveLength(3);
    expect(participants[0]).toEqual({ participantCode: expect.stringMatching(/^P\d{3}$/), accessKey: expect.any(String), yearGroup: 5 });
    expect(database.createParticipants).toHaveBeenCalledWith(3, 5);
  });

  it('refuses everyone who is not a researcher', async () => {
    const { database } = databaseFixture();
    const pupil = await database.createGuest('Hana', 'car');
    const token = jwt.sign({ playerId: pupil.id }, env.JWT_SECRET);

    const asPupil = await handleApiRequest(request(
      '/api/study/participants', 'POST', { count: 3, yearGroup: 5 }, token,
    ), env, database);
    const signedOut = await handleApiRequest(request(
      '/api/study/participants', 'POST', { count: 3, yearGroup: 5 },
    ), env, database);

    expect(asPupil.status).toBe(403);
    expect(await asPupil.json()).toEqual({ message: 'Researchers only' });
    expect(signedOut.status).toBe(401);
    expect(database.createParticipants).not.toHaveBeenCalled();
  });

  it('checks the request before creating anyone', async () => {
    const { database, players } = databaseFixture();
    const token = await researcher(database, players);

    const response = await handleApiRequest(request(
      '/api/study/participants', 'POST', { count: 3, yearGroup: 2 }, token,
    ), env, database);

    expect(response.status).toBe(400);
    expect(database.createParticipants).not.toHaveBeenCalled();
  });

  it('signs a pupil in with the code and letters on their card', async () => {
    const { database } = databaseFixture();
    const [card] = await database.createParticipants(1, 4);

    const response = await handleApiRequest(request(
      '/api/auth/participant', 'POST', { code: card.participantCode.toLowerCase(), key: card.accessKey.toLowerCase() },
    ), env, database);

    expect(response.status).toBe(200);
    const body = await response.json() as { player: Record<string, unknown>; token: string };
    // The profile holds the code where a name would be, and nothing personal.
    expect(body.player).toMatchObject({
      displayName: card.participantCode, participantCode: card.participantCode, yearGroup: 4, username: null,
    });
    expect(body.player).not.toHaveProperty('accessKey');
    expect(jwt.verify(body.token, env.JWT_SECRET)).toMatchObject({ playerId: body.player.id });
  });

  it('gives one message for a wrong key and an unknown code', async () => {
    const { database } = databaseFixture();
    const [card] = await database.createParticipants(1, 4);

    for (const attempt of [
      { code: card.participantCode, key: 'ZZZZ' },
      { code: 'P999', key: card.accessKey },
    ]) {
      const response = await handleApiRequest(request('/api/auth/participant', 'POST', attempt), env, database);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ message: 'Check the code and letters on your card' });
    }
  });

  it('saves a pupil’s feedback on a study game they played', async () => {
    const { database } = databaseFixture();
    const [card] = await database.createParticipants(1, 5);
    const token = jwt.sign({ playerId: `synthetic-${card.participantCode}` }, env.JWT_SECRET);
    const answers = {
      gameRef: 'db-game-1', itemsVersion: 'placeholder-v1', enjoy: [5, 4, 4, 5],
      playAgain: 'YES', ratings: { Addition: 'JUST_RIGHT' }, preference: null,
    };

    const saved = await handleApiRequest(request('/api/study/feedback', 'POST', answers, token), env, database);
    expect(saved.status).toBe(201);
    expect(database.saveFeedback).toHaveBeenCalledWith(`synthetic-${card.participantCode}`, answers);

    // A game this pupil was not in.
    const unknown = await handleApiRequest(request(
      '/api/study/feedback', 'POST', { ...answers, gameRef: 'another-game' }, token,
    ), env, database);
    expect(unknown.status).toBe(404);

    const malformed = await handleApiRequest(request(
      '/api/study/feedback', 'POST', { ...answers, enjoy: [9, 9, 9, 9] }, token,
    ), env, database);
    expect(malformed.status).toBe(400);
    expect(database.saveFeedback).toHaveBeenCalledTimes(2);
  });

  it('takes feedback from study participants only', async () => {
    const { database } = databaseFixture();
    const visitor = await database.createGuest('Hana', 'car');
    const token = jwt.sign({ playerId: visitor.id }, env.JWT_SECRET);
    const answers = {
      gameRef: 'db-game-1', itemsVersion: 'placeholder-v1', enjoy: [5, 4, 4, 5], playAgain: 'YES', ratings: {},
    };

    expect((await handleApiRequest(request('/api/study/feedback', 'POST', answers, token), env, database)).status).toBe(403);
    expect((await handleApiRequest(request('/api/study/feedback', 'POST', answers), env, database)).status).toBe(401);
    expect(database.saveFeedback).not.toHaveBeenCalled();
  });

  it('keeps the researcher’s pages for researchers', async () => {
    const { database, players } = databaseFixture();
    const admin = await researcher(database, players);
    const pupil = jwt.sign({ playerId: (await database.createGuest('Hana', 'car')).id }, env.JWT_SECRET);

    for (const [path, method, body] of [
      ['/api/study/overview', 'GET', undefined],
      ['/api/study/export', 'GET', undefined],
      ['/api/study/groups', 'POST', { session: 1 }],
      ['/api/study/groups/move', 'POST', { participantCode: 'P001', groupCode: 'G01' }],
    ] as const) {
      expect((await handleApiRequest(request(path, method, body, pupil), env, database)).status).toBe(403);
      expect((await handleApiRequest(request(path, method, body), env, database)).status).toBe(401);
      expect((await handleApiRequest(request(path, method, body, admin), env, database)).status).toBeLessThan(300);
    }
    expect(database.createGroups).toHaveBeenCalledWith(1);
    expect(database.moveParticipant).toHaveBeenCalledWith('P001', 'G01', undefined);
    // An unknown group is reported, not silently accepted.
    const unknown = await handleApiRequest(request(
      '/api/study/groups/move', 'POST', { participantCode: 'P001', groupCode: 'G99' }, admin,
    ), env, database);
    expect(unknown.status).toBe(404);
  });

  it('gives a researcher all study data as one ZIP of CSV files', async () => {
    const { database, players } = databaseFixture();
    const admin = await researcher(database, players);

    const response = await handleApiRequest(request('/api/study/export', 'GET', undefined, admin), env, database);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/zip');
    expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename="mathopoly-study-data-\d{8}-\d{4}\.zip"$/);
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual([
      'README.txt', 'attempts.csv', 'feedback.csv', 'game_players.csv', 'games.csv', 'group_changes.csv',
      'groups.csv', 'participants.csv', 'snapshots.csv',
    ]);
    expect(strFromU8(files['participants.csv']).split('\r\n')).toEqual([
      'participantCode,yearGroup,groupCode,trainingComplete,createdAt',
      'P001,5,G01,true,2026-11-25T01:00:00.000Z',
      '',
    ]);
  });

  it('says when a class cannot be split into groups', async () => {
    const { database, players } = databaseFixture();
    const admin = await researcher(database, players);
    (database.createGroups as jest.Mock).mockResolvedValueOnce(null);

    const response = await handleApiRequest(request('/api/study/groups', 'POST', { session: 1 }, admin), env, database);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ message: expect.stringMatching(/3 or 4 pupils/) });
  });

  it('tells a pupil their next step, and lets only the right pupil announce the shared room', async () => {
    const { database } = databaseFixture();
    const [card] = await database.createParticipants(1, 5);
    const token = jwt.sign({ playerId: `synthetic-${card.participantCode}` }, env.JWT_SECRET);
    const facts = {
      participantCode: card.participantCode, trained: true, finishedPositions: [], roomCodes: {},
      group: { code: 'G01', session: 1, firstMode: 'MULTI', members: [card.participantCode, 'P998', 'P999'], trainedCount: 3 },
    };
    (database.studyFacts as jest.Mock).mockResolvedValue(facts);

    const step = await handleApiRequest(request('/api/study/me', 'GET', undefined, token), env, database);
    expect(await step.json()).toMatchObject({ step: 'GAME', isHost: true, study: { mode: 'MULTI', groupSize: 3 } });
    const announced = await handleApiRequest(request('/api/study/room', 'POST', { roomCode: 'abc234' }, token), env, database);
    expect(announced.status).toBe(201);
    expect(database.saveStudyRoom).toHaveBeenCalledWith('G01', 1, 'ABC234');

    // Not the member who opens the room.
    (database.studyFacts as jest.Mock).mockResolvedValue({ ...facts, participantCode: 'P999' });
    expect((await handleApiRequest(request('/api/study/room', 'POST', { roomCode: 'ABC234' }, token), env, database)).status).toBe(403);
    // Not a study participant at all.
    (database.studyFacts as jest.Mock).mockResolvedValue(null);
    expect((await handleApiRequest(request('/api/study/me', 'GET', undefined, token), env, database)).status).toBe(403);
  });

  it('will not store a name or a username on a study profile', async () => {
    const { database, players } = databaseFixture();
    const [card] = await database.createParticipants(1, 6);
    const id = `synthetic-${card.participantCode}`;
    const token = jwt.sign({ playerId: id }, env.JWT_SECRET);

    const rename = await handleApiRequest(request('/api/auth/me', 'PATCH', { displayName: 'Aina' }, token), env, database);
    const claim = await handleApiRequest(request(
      '/api/auth/claim', 'POST', { username: 'aina', pin: '123456' }, token,
    ), env, database);
    // Choosing another token stores nothing personal, so it is allowed.
    const restyle = await handleApiRequest(request('/api/auth/me', 'PATCH', { avatar: 'dog' }, token), env, database);

    expect(rename.status).toBe(403);
    expect(claim.status).toBe(403);
    expect(restyle.status).toBe(200);
    expect(players.get(id)).toMatchObject({ displayName: card.participantCode, username: null, avatar: 'dog' });
  });
});

describe('Cloudflare auth HTTP contracts', () => {
  it('serves the health route before requiring database secrets', async () => {
    const response = await handleApiRequest(request('/api/health'), {} as WorkerEnv);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok', environment: 'production' });
  });

  it('creates the same anonymous profile response and a Render-compatible JWT', async () => {
    const { database } = databaseFixture();
    const response = await handleApiRequest(
      request('/api/auth/guest', 'POST', { displayName: '  Hana  ' }), env, database,
    );
    expect(response.status).toBe(201);
    const body = await response.json() as { player: DatabasePlayer; token: string };
    expect(body.player).toEqual({
      id: 'synthetic-player-1', displayName: 'Hana', avatar: 'tophat',
      role: 'PLAYER', isClaimed: false, username: null,
      // A normal profile is not a study participant.
      participantCode: null, yearGroup: null,
    });
    expect(body.player).not.toHaveProperty('pinHash');
    expect(jwt.verify(body.token, env.JWT_SECRET)).toMatchObject({ playerId: body.player.id });
  });

  it('accepts an existing Render token, refreshes it, and preserves identity when restyling', async () => {
    const { database } = databaseFixture();
    const player = await database.createGuest('Hana', 'car');
    const oldToken = jwt.sign({ playerId: player.id }, env.JWT_SECRET, { expiresIn: '90d' });
    const me = await handleApiRequest(request('/api/auth/me', 'GET', undefined, oldToken), env, database);
    expect((await me.json() as { player: DatabasePlayer }).player.id).toBe(player.id);
    const refresh = await handleApiRequest(
      request('/api/auth/refresh', 'POST', undefined, oldToken), env, database,
    );
    const refreshed = await refresh.json() as { player: DatabasePlayer; token: string };
    expect(refreshed.player.id).toBe(player.id);
    expect(jwt.verify(refreshed.token, env.JWT_SECRET)).toMatchObject({ playerId: player.id });
    const updated = await handleApiRequest(request(
      '/api/auth/me', 'PATCH', { displayName: 'Aina', avatar: 'dog' }, refreshed.token,
    ), env, database);
    expect(await updated.json()).toMatchObject({ player: { id: player.id, displayName: 'Aina', avatar: 'dog' } });
    expect(database.createGuest).toHaveBeenCalledTimes(1);
  });

  it('claims a profile at bcrypt cost 10 and restores the same identity on another device', async () => {
    const { database, players } = databaseFixture();
    const player = await database.createGuest('Hana', 'car');
    const token = jwt.sign({ playerId: player.id }, env.JWT_SECRET);
    const claimed = await handleApiRequest(request(
      '/api/auth/claim', 'POST', { username: '  HANA_1 ', pin: '123456' }, token,
    ), env, database);
    expect(claimed.status).toBe(200);
    const publicBody = await claimed.json() as { player: DatabasePlayer };
    expect(publicBody.player).toMatchObject({ id: player.id, isClaimed: true, username: 'hana_1' });
    expect(publicBody.player).not.toHaveProperty('pinHash');
    expect(bcrypt.getRounds(players.get(player.id)!.pinHash!)).toBe(10);
    const signedIn = await handleApiRequest(request(
      '/api/auth/signin', 'POST', { username: 'HANA_1', pin: '123456' },
    ), env, database);
    expect(signedIn.status).toBe(200);
    expect(await signedIn.json()).toMatchObject({ player: { id: player.id }, token: expect.any(String) });
  });

  it('returns validation errors and rejects unauthenticated changes', async () => {
    const { database } = databaseFixture();
    const guest = await handleApiRequest(request(
      '/api/auth/guest', 'POST', { displayName: 'x' },
    ), env, database);
    expect(guest.status).toBe(400);
    expect(await guest.json()).toMatchObject({ message: 'Nickname must be at least 2 characters', errors: expect.any(Array) });
    expect(database.createGuest).not.toHaveBeenCalled();
    const update = await handleApiRequest(request(
      '/api/auth/me', 'PATCH', { displayName: 'Someone' },
    ), env, database);
    expect(update.status).toBe(401);
    expect(await update.json()).toEqual({ message: 'Authentication required' });
    expect(database.updateProfile).not.toHaveBeenCalled();
  });

  it('uses one failure message for an unknown username or incorrect PIN', async () => {
    const { database } = databaseFixture();
    const player = await database.createGuest('Hana', 'car');
    await database.claimPlayer(player.id, 'hana', await bcrypt.hash('123456', 10));
    for (const username of ['hana', 'unknown']) {
      const response = await handleApiRequest(request(
        '/api/auth/signin', 'POST', { username, pin: '654321' },
      ), env, database);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ message: 'Wrong username or PIN' });
    }
  });

  it('handles a username uniqueness race as a conflict', async () => {
    const { database } = databaseFixture();
    const player = await database.createGuest('Hana', 'car');
    jest.mocked(database.claimPlayer).mockRejectedValueOnce({ code: '23505' });
    const response = await handleApiRequest(request(
      '/api/auth/claim', 'POST', { username: 'hana', pin: '123456' },
      jwt.sign({ playerId: player.id }, env.JWT_SECRET),
    ), env, database);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ message: 'That username is already taken' });
  });

  it('distinguishes a removed profile from an invalid or expired token', async () => {
    const { database } = databaseFixture();
    const missing = await handleApiRequest(request(
      '/api/auth/me', 'GET', undefined, jwt.sign({ playerId: 'removed' }, env.JWT_SECRET),
    ), env, database);
    expect(missing.status).toBe(401);
    expect(await missing.json()).toEqual({ message: 'Profile no longer exists' });
    for (const token of [
      'invalid-token', jwt.sign({ playerId: 'removed' }, env.JWT_SECRET, { expiresIn: -1 }),
      jwt.sign({ playerId: 'removed' }, 'another-synthetic-secret'),
    ]) {
      const response = await handleApiRequest(request('/api/auth/me', 'GET', undefined, token), env, database);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ message: 'Authentication required' });
    }
  });

  it('returns a controlled error for malformed JSON without touching identity rows', async () => {
    const { database } = databaseFixture();
    const response = await handleApiRequest(new Request('https://synthetic.invalid/api/auth/guest', {
      method: 'POST', body: '{invalid', headers: { 'content-type': 'application/json' },
    }), env, database);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: 'Invalid JSON body' });
    expect(database.createGuest).not.toHaveBeenCalled();
  });
});
