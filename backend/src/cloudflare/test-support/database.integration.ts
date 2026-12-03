import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after as afterAll, before as beforeAll, beforeEach, describe, it } from 'node:test';
import { expect } from 'expect';
import { PGlite } from '@electric-sql/pglite';
import { SKILL_NAMES } from '../../features/game/game.constants';
import type { AttemptRecord } from '../../features/game/game.persistence.types';
import { makeFinishedFixture, makeGameState, makePrivateChallenge } from '../../test/game.fixtures';
import {
  CloudflareDatabase, CloudflarePersistence, type DurableAttemptEvent, type SqlExecutor,
} from '../database';

// Invoked by the Jest wrapper, outside Jest's VM. Every query runs against
// an in-memory PostgreSQL instance created here.
// Neither dotenv nor the project's database URL is imported by this suite.
describe('Cloudflare SQL against the existing PostgreSQL schema', () => {
  let postgres: PGlite;
  let executor: SqlExecutor;
  let persistence: CloudflarePersistence;
  let database: CloudflareDatabase;

  beforeAll(async () => {
    postgres = new PGlite();
    await postgres.waitReady;
    // Every migration, oldest first: the same schema the live database reaches.
    const migrations = resolve(process.cwd(), 'prisma/migrations');
    const folders = readdirSync(migrations, { withFileTypes: true })
      .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    for (const folder of folders) {
      await postgres.exec(readFileSync(resolve(migrations, folder, 'migration.sql'), 'utf8'));
    }
    executor = {
      async query<T>(text: string, values: unknown[] = []): Promise<T[]> {
        const result = await postgres.query<T>(text, values);
        return result.rows;
      },
      async transaction(statements) {
        return postgres.transaction(async (tx) => {
          const results: Record<string, unknown>[][] = [];
          for (const statement of statements) {
            const result = await tx.query<Record<string, unknown>>(statement.text, statement.values);
            results.push(result.rows);
          }
          return results;
        });
      },
    };
    persistence = new CloudflarePersistence('synthetic-unused-connection', executor);
    database = new CloudflareDatabase('synthetic-unused-connection', executor);
  }, { timeout: 30_000 });

  beforeEach(async () => {
    await postgres.exec('TRUNCATE question_attempts, mastery_states, game_players, games, study_snapshots, study_feedback, study_groups, study_rooms, study_group_changes, players, skills, study_counters CASCADE');
    for (const name of SKILL_NAMES) {
      await postgres.query('INSERT INTO skills (id, name) VALUES ($1, $2)', [`skill-${name}`, name]);
    }
    for (const id of ['db-player-1', 'db-player-2']) {
      await postgres.query('INSERT INTO players (id, "displayName") VALUES ($1, $2)', [id, id]);
    }
  });

  afterAll(async () => {
    await postgres?.close();
  });

  function event(id = 'synthetic-attempt-1', overrides: Partial<AttemptRecord> = {}): DurableAttemptEvent {
    const state = makeGameState();
    return {
      id, answeredAt: new Date().toISOString(),
      record: {
        player: state.players[0], dbGameId: state.dbGameId,
        challenge: makePrivateChallenge(), selectedIndex: 1, timeMs: 4_000,
        previousMastery: 0.4, newMastery: 0.55, isCorrect: true, ...overrides,
      },
    };
  }

  async function masteryRow() {
    const result = await postgres.query<{
      pMastery: number; attempts: number; correct: number; lastPracticedAt: Date | null;
    }>('SELECT "pMastery", attempts, correct, "lastPracticedAt" FROM mastery_states');
    return result.rows[0];
  }

  it('keeps mastery and answer evidence atomic and applies a retried event once', async () => {
    const answered = event();
    await persistence.persistAttempt(answered);
    await persistence.persistAttempt(answered);
    expect(await masteryRow()).toMatchObject({ pMastery: 0.55, attempts: 1, correct: 1 });
    const attempts = await postgres.query<{
      id: string; opportunityIndex: number; questionData: { answer: number }; selectedAnswer: string;
    }>('SELECT id, "opportunityIndex", "questionData", "selectedAnswer" FROM question_attempts');
    expect(attempts.rows).toHaveLength(1);
    expect(attempts.rows[0]).toMatchObject({ id: answered.id, opportunityIndex: 1, selectedAnswer: '2' });
    expect(attempts.rows[0].questionData.answer).toBe(2);
  });

  it('retains timeout and hinted opportunities without counting them as independent evidence', async () => {
    const first = event();
    await persistence.persistAttempt(first);
    const practiceTime = (await masteryRow()).lastPracticedAt;
    const timeout = event('synthetic-timeout', {
      selectedIndex: null, previousMastery: 0.55, newMastery: 0.55, isCorrect: false,
    });
    timeout.answeredAt = new Date(Date.now() + 1_000).toISOString();
    await persistence.persistAttempt(timeout);
    const assisted = event('synthetic-assisted', {
      challenge: makePrivateChallenge({ hintRequestedAt: 5_000 }),
      previousMastery: 0.55, newMastery: 0.55,
    });
    assisted.answeredAt = new Date(Date.now() + 2_000).toISOString();
    await persistence.persistAttempt(assisted);
    expect(await masteryRow()).toEqual({
      pMastery: 0.55, attempts: 3, correct: 1, lastPracticedAt: practiceTime,
    });
    const attempts = await postgres.query<{ opportunityIndex: number; timedOut: boolean; hintLevel: number }>(
      'SELECT "opportunityIndex", "timedOut", "hintLevel" FROM question_attempts ORDER BY "opportunityIndex"',
    );
    expect(attempts.rows).toEqual([
      { opportunityIndex: 1, timedOut: false, hintLevel: 0 },
      { opportunityIndex: 2, timedOut: true, hintLevel: 0 },
      { opportunityIndex: 3, timedOut: false, hintLevel: 1 },
    ]);
    const priors = await persistence.loadPriors(['db-player-1', 'db-player-2']);
    expect(priors.get('db-player-1')?.attempts).toEqual({ Addition: 1 });
    expect(priors.get('db-player-1')?.mastery.Addition).toBeCloseTo(0.55, 6);
    expect(priors.has('db-player-2')).toBe(false);
  });

  it('records an incorrect independent answer and advances its lifetime opportunity index', async () => {
    await persistence.persistAttempt(event());
    await persistence.persistAttempt(event('synthetic-wrong-answer', {
      selectedIndex: 0, previousMastery: 0.55, newMastery: 0.3, isCorrect: false,
    }));
    expect(await masteryRow()).toMatchObject({ pMastery: 0.3, attempts: 2, correct: 1 });
    expect((await persistence.loadPriors(['db-player-1'])).get('db-player-1')?.attempts.Addition).toBe(2);
  });

  it('loads historical independent counts separately for each learner and skill', async () => {
    for (let n = 0; n < 12; n++) {
      await persistence.persistAttempt(event(`learner-1-addition-${n}`, {
        selectedIndex: n < 7 ? 1 : null,
        previousMastery: 0.6, newMastery: 0.6, isCorrect: n < 7,
      }));
    }
    for (let n = 0; n < 5; n++) {
      await persistence.persistAttempt(event(`learner-1-division-${n}`, {
        challenge: makePrivateChallenge({ skillName: 'Division' }), selectedIndex: null,
        previousMastery: 0.1, newMastery: 0.1, isCorrect: false,
      }));
    }
    for (let n = 0; n < 9; n++) {
      await persistence.persistAttempt(event(`learner-2-addition-${n}`, {
        player: makeGameState().players[1], selectedIndex: n < 3 ? 1 : null,
        previousMastery: 0.4, newMastery: 0.4, isCorrect: n < 3,
      }));
    }

    const priors = await persistence.loadPriors(['db-player-1', 'db-player-2']);
    expect(priors.get('db-player-1')?.attempts).toEqual({ Addition: 7, Division: 0 });
    expect(priors.get('db-player-2')?.attempts).toEqual({ Addition: 3 });
    expect(priors.get('db-player-1')?.mastery.Addition).toBeCloseTo(0.6, 6);
    expect(priors.get('db-player-1')?.mastery.Division).toBe(0.1);
  });

  for (const isCorrect of [true, false]) {
    it(`retains a first assisted answer (${isCorrect}) without inventing independent practice`, async () => {
      const assisted = event('synthetic-first-assisted', {
        challenge: makePrivateChallenge({ hintRequestedAt: 3_000 }),
        previousMastery: 0.4, newMastery: 0.4, selectedIndex: isCorrect ? 1 : 0, isCorrect,
      });
      await persistence.persistAttempt(assisted);
      expect(await masteryRow()).toEqual({
        pMastery: 0.4, attempts: 1, correct: 0, lastPracticedAt: null,
      });
      const rows = await postgres.query<{
        isCorrect: boolean; timedOut: boolean; hintLevel: number;
        pMasteryBefore: number; pMasteryAfter: number; opportunityIndex: number;
      }>(`SELECT "isCorrect", "timedOut", "hintLevel", "pMasteryBefore",
        "pMasteryAfter", "opportunityIndex" FROM question_attempts`);
      expect(rows.rows).toEqual([{
        isCorrect, timedOut: false, hintLevel: 1,
        pMasteryBefore: 0.4, pMasteryAfter: 0.4, opportunityIndex: 1,
      }]);
      expect((await persistence.loadPriors(['db-player-1'])).get('db-player-1')?.attempts.Addition).toBe(0);
    });
  }

  it('does not create a practice timestamp when the first observation is a timeout', async () => {
    await persistence.persistAttempt(event('synthetic-first-timeout', {
      selectedIndex: null, newMastery: 0.4, isCorrect: false,
    }));
    expect(await masteryRow()).toEqual({ pMastery: 0.4, attempts: 1, correct: 0, lastPracticedAt: null });
    expect((await persistence.loadPriors(['db-player-1'])).get('db-player-1')?.attempts.Addition).toBe(0);
  });

  it('rolls back the whole attempt when a required identity row is absent', async () => {
    const invalid = event();
    invalid.record.player = { ...invalid.record.player, playerId: 'synthetic-missing-player' };
    await expect(persistence.persistAttempt(invalid)).rejects.toThrow();
    expect((await postgres.query('SELECT id FROM question_attempts')).rows).toHaveLength(0);
    expect((await postgres.query('SELECT id FROM mastery_states')).rows).toHaveLength(0);
  });

  it('rolls back a mastery increment if the corresponding evidence insert fails', async () => {
    await persistence.persistAttempt(event());
    const invalid = event('synthetic-invalid-evidence');
    invalid.record.challenge = {
      ...invalid.record.challenge,
      context: null as unknown as AttemptRecord['challenge']['context'],
    };
    await expect(persistence.persistAttempt(invalid)).rejects.toMatchObject({ code: '23502' });
    expect(await masteryRow()).toMatchObject({ pMastery: 0.55, attempts: 1, correct: 1 });
    expect((await postgres.query('SELECT id FROM question_attempts')).rows).toHaveLength(1);
  });

  it('reports missing seed data instead of acknowledging an unrecorded event', async () => {
    await postgres.query('DELETE FROM skills WHERE name = $1', ['Addition']);
    await expect(persistence.persistAttempt(event())).rejects.toThrow('Missing seeded skill: Addition');
    expect((await postgres.query('SELECT id FROM question_attempts')).rows).toHaveLength(0);
  });

  it('skips bot answers before issuing database writes', async () => {
    const bot = event();
    bot.record.player = { ...bot.record.player, isBot: true, playerId: 'synthetic-bot' };
    await persistence.persistAttempt(bot);
    expect((await postgres.query('SELECT id FROM question_attempts')).rows).toHaveLength(0);
    expect((await postgres.query('SELECT id FROM mastery_states')).rows).toHaveLength(0);
  });

  it('saves a finished game and bot seat idempotently without requiring a bot identity', async () => {
    const { state, scores } = makeFinishedFixture();
    state.players[1].isBot = true;
    state.players[1].playerId = 'synthetic-bot';
    const resultEvent = { state, scores, endedAt: new Date().toISOString() };
    await persistence.persistGameResult(resultEvent);
    await persistence.persistGameResult(resultEvent);
    const games = await postgres.query<{ id: string; status: string }>('SELECT id, status FROM games');
    expect(games.rows).toEqual([{ id: state.dbGameId, status: 'FINISHED' }]);
    const seats = await postgres.query<{ playerId: string | null; turnOrder: number; isBot: boolean }>(
      'SELECT "playerId", "turnOrder", "isBot" FROM game_players ORDER BY "turnOrder"',
    );
    expect(seats.rows).toEqual([
      { playerId: 'db-player-1', turnOrder: 0, isBot: false },
      { playerId: null, turnOrder: 1, isBot: true },
    ]);
  });

  it('puts a game on record when it starts and completes the same row when it ends', async () => {
    const { state, scores } = makeFinishedFixture();
    const playing = { ...state, phase: 'PLAYING' as const };
    await persistence.persistGameStart({ state: playing });
    await persistence.persistGameStart({ state: playing });

    const started = await postgres.query('SELECT id, status, "endedAt", "endReason", "isStudy", mode FROM games');
    expect(started.rows).toEqual([{
      id: state.dbGameId, status: 'PLAYING', endedAt: null, endReason: null, isStudy: false, mode: null,
    }]);
    // Every seat is on record from the start, so an interrupted game still shows who was in it.
    expect((await postgres.query('SELECT "turnOrder" FROM game_players ORDER BY "turnOrder"')).rows)
      .toEqual([{ turnOrder: 0 }, { turnOrder: 1 }]);

    await persistence.persistGameResult({ state: { ...state, endReason: 'TIME_UP' }, scores, endedAt: new Date().toISOString() });
    const ended = await postgres.query<{ status: string; endReason: string; endedAt: Date | null }>(
      'SELECT status, "endReason", "endedAt" FROM games');
    expect(ended.rows).toHaveLength(1);
    expect(ended.rows[0]).toMatchObject({ status: 'FINISHED', endReason: 'TIME_UP' });
    expect(ended.rows[0].endedAt).not.toBeNull();
    expect((await postgres.query('SELECT id FROM game_players')).rows).toHaveLength(2);

    // A start that arrives late must not reopen a finished game.
    await persistence.persistGameStart({ state: playing });
    expect((await postgres.query('SELECT status FROM games')).rows).toEqual([{ status: 'FINISHED' }]);
  });

  it('saves a study game with its mode and group, and pupils by code only', async () => {
    const [card] = await database.createParticipants(1, 5);
    const pupil = await database.findParticipantByCode(card.participantCode);
    const { state, scores } = makeFinishedFixture();
    state.study = { mode: 'SOLO', groupCode: 'G07', groupSize: 3, session: 2, orderPosition: 2 };
    state.players[0] = { ...state.players[0], playerId: pupil!.id, name: 'Aina', participantCode: card.participantCode, autopilot: true };
    state.players[1] = { ...state.players[1], isBot: true, playerId: 'synthetic-bot', name: 'Bot Ali' };

    await persistence.persistGameStart({ state: { ...state, phase: 'PLAYING' } });
    await persistence.persistGameResult({ state, scores, endedAt: new Date().toISOString() });

    const games = await postgres.query(
      'SELECT "isStudy", mode, "groupCode", "groupSize", session, "orderPosition", "endReason" FROM games');
    expect(games.rows).toEqual([{
      isStudy: true, mode: 'SOLO', groupCode: 'G07', groupSize: 3, session: 2, orderPosition: 2,
      // The only pupil was away at the end, so the result is not theirs.
      endReason: 'DISCONNECTED',
    }]);
    const seats = await postgres.query('SELECT name, "isBot", "awayAtEnd" FROM game_players ORDER BY "turnOrder"');
    expect(seats.rows).toEqual([
      { name: card.participantCode, isBot: false, awayAtEnd: true },
      { name: 'Bot Ali', isBot: true, awayAtEnd: false },
    ]);
    // The name the pupil typed is nowhere in the database.
    const stored = JSON.stringify([
      (await postgres.query('SELECT * FROM players')).rows,
      (await postgres.query('SELECT * FROM game_players')).rows,
    ]);
    expect(stored).not.toContain('Aina');
  });

  it('saves a pupil’s feedback once, and only for a study game they played', async () => {
    const { state, scores } = makeFinishedFixture();
    state.study = { mode: 'MULTI', groupCode: 'G02', groupSize: 4, session: 1, orderPosition: 2 };
    await persistence.persistGameResult({ state, scores, endedAt: new Date().toISOString() });
    const answers = {
      gameRef: state.dbGameId, itemsVersion: 'placeholder-v1', enjoy: [5, 4, 3, 5] as [number, number, number, number],
      playAgain: 'MAYBE' as const, ratings: { Overall: 'TOO_HARD' as const },
      preference: 'MULTI' as const,
    };

    expect(await database.saveFeedback('db-player-1', answers)).toBe(true);
    // A reload sends it again with other faces: the first answer stays.
    expect(await database.saveFeedback('db-player-1', { ...answers, enjoy: [1, 1, 1, 1], playAgain: 'NO' })).toBe(true);

    const rows = await postgres.query(`SELECT "gameId", "playerId", "itemsVersion", enjoy1, enjoy2, enjoy3, enjoy4,
      "playAgain", ratings, preference FROM study_feedback`);
    expect(rows.rows).toEqual([{
      gameId: state.dbGameId, playerId: 'db-player-1', itemsVersion: 'placeholder-v1',
      enjoy1: 5, enjoy2: 4, enjoy3: 3, enjoy4: 5, playAgain: 'MAYBE',
      ratings: { Overall: 'TOO_HARD' }, preference: 'MULTI',
    }]);

    // Someone who was not in that game, and a game that does not exist.
    await postgres.query('INSERT INTO players (id, "displayName") VALUES ($1, $1)', ['db-outsider']);
    expect(await database.saveFeedback('db-outsider', answers)).toBe(false);
    expect(await database.saveFeedback('db-player-1', { ...answers, gameRef: 'no-such-game' })).toBe(false);
    expect((await postgres.query('SELECT id FROM study_feedback')).rows).toHaveLength(1);
  });

  it('takes no feedback for a normal game', async () => {
    const { state, scores } = makeFinishedFixture();
    await persistence.persistGameResult({ state, scores, endedAt: new Date().toISOString() });

    expect(await database.saveFeedback('db-player-1', {
      gameRef: state.dbGameId, itemsVersion: 'placeholder-v1', enjoy: [5, 5, 5, 5], playAgain: 'YES', ratings: {},
    })).toBe(false);
    expect((await postgres.query('SELECT id FROM study_feedback')).rows).toHaveLength(0);
  });

  it('puts ungrouped pupils into groups of four or three with a balanced play order', async () => {
    await database.createParticipants(11, 5);
    const codes = await database.createGroups(2);

    expect(codes).toEqual(['G01', 'G02', 'G03']);
    const overview = await database.studyOverview();
    expect(overview.groups.map((group) => group.session)).toEqual([2, 2, 2]);
    // 11 pupils: two fours and a three, nobody left over.
    const sizes = codes!.map((code) => overview.participants.filter((pupil) => pupil.groupCode === code).length);
    expect(sizes).toEqual([4, 4, 3]);
    expect(overview.participants.every((pupil) => pupil.groupCode !== null)).toBe(true);
    // The first game alternates between the modes from one group to the next.
    const modes = overview.groups.map((group) => group.firstMode);
    expect(modes[0]).not.toBe(modes[1]);
    expect(modes[1]).not.toBe(modes[2]);

    // Nobody is waiting now, so there is nothing to split.
    expect(await database.createGroups(2)).toBeNull();
    // Later arrivals get the next group codes.
    await database.createParticipants(3, 5);
    expect(await database.createGroups(3)).toEqual(['G04']);
  });

  it('will not make groups from 5 pupils, and leaves them untouched', async () => {
    await database.createParticipants(5, 4);
    expect(await database.createGroups(1)).toBeNull();
    expect((await database.studyOverview()).participants.every((pupil) => pupil.groupCode === null)).toBe(true);
    expect((await postgres.query('SELECT code FROM study_groups')).rows).toHaveLength(0);
  });

  it('moves a pupil between groups and keeps a record of the move', async () => {
    await database.createParticipants(8, 5);
    await database.createGroups(1);
    const before = (await database.studyOverview()).participants.find((pupil) => pupil.participantCode === 'P001')!;
    const target = before.groupCode === 'G01' ? 'G02' : 'G01';

    expect(await database.moveParticipant('P001', target, 'Asked by the teacher')).toBe(true);
    expect(await database.moveParticipant('P001', 'G77')).toBe(false);
    expect(await database.moveParticipant('P999', target)).toBe(false);
    expect(await database.moveParticipant('P002', null)).toBe(true);

    const after = (await database.studyOverview()).participants;
    expect(after.find((pupil) => pupil.participantCode === 'P001')!.groupCode).toBe(target);
    expect(after.find((pupil) => pupil.participantCode === 'P002')!.groupCode).toBeNull();
    const log = await postgres.query('SELECT "participantCode", "fromGroup", "toGroup", note FROM study_group_changes ORDER BY "createdAt"');
    expect(log.rows).toHaveLength(2);
    expect(log.rows[0]).toEqual({ participantCode: 'P001', fromGroup: before.groupCode, toGroup: target, note: 'Asked by the teacher' });
    expect(log.rows[1]).toMatchObject({ participantCode: 'P002', toGroup: null });
  });

  it('reports what a pupil has done, for deciding their next step', async () => {
    await database.createParticipants(3, 6);
    await database.createGroups(1);
    const pupil = (await database.findParticipantByCode('P002'))!;
    expect(await database.studyFacts('db-player-1')).toBeNull();
    expect(await database.studyFacts(pupil.id)).toMatchObject({
      participantCode: 'P002', trained: false, finishedPositions: [], roomCodes: {},
      group: { code: 'G01', session: 1, members: ['P001', 'P002', 'P003'], trainedCount: 0 },
    });

    await persistence.persistSnapshot(pupil.id, { mastery: {}, attempts: {}, responseTimesMs: [] });
    const { state, scores } = makeFinishedFixture();
    state.study = { mode: 'SOLO', groupCode: 'G01', groupSize: 3, session: 1, orderPosition: 1 };
    state.players[0] = { ...state.players[0], playerId: pupil.id, participantCode: 'P002' };
    await persistence.persistGameStart({ state: { ...state, phase: 'PLAYING' } });
    // A game that has started but not finished does not count as played.
    expect((await database.studyFacts(pupil.id))!.finishedPositions).toEqual([]);
    await persistence.persistGameResult({ state, scores, endedAt: new Date().toISOString() });
    await database.saveStudyRoom('G01', 2, 'ABC234');
    await database.saveStudyRoom('G01', 2, 'XYZ789');

    expect(await database.studyFacts(pupil.id)).toMatchObject({
      trained: true, finishedPositions: [1], roomCodes: { 2: 'XYZ789' }, group: { trainedCount: 1 },
    });
    const row = (await database.studyOverview()).participants.find((entry) => entry.participantCode === 'P002')!;
    expect(row).toMatchObject({ trained: true, gamesFinished: 1, feedbackGiven: 0, yearGroup: 6 });
  });

  it('keeps the first training snapshot and returns it for a study game', async () => {
    const snapshot = {
      mastery: { Addition: 0.91, Subtraction: 0.42, Multiplication: 0.1, Division: 0.07 },
      attempts: { Addition: 3, Subtraction: 3, Multiplication: 2, Division: 3 },
      responseTimesMs: [4200, 6100, 9800],
    };
    await persistence.persistSnapshot('db-player-1', snapshot);
    // A repeat (a retried request) must not replace what both games start from.
    await persistence.persistSnapshot('db-player-1', { ...snapshot, mastery: { Addition: 0.01 } });

    const loaded = await persistence.loadSnapshots(['db-player-1', 'db-player-2']);
    expect(loaded.get('db-player-1')).toEqual(snapshot);
    // A pupil who has not finished the training round has no snapshot.
    expect(loaded.has('db-player-2')).toBe(false);
    expect((await persistence.loadSnapshots([])).size).toBe(0);
    expect((await postgres.query('SELECT id FROM study_snapshots')).rows).toHaveLength(1);
  });

  it('loads a group’s other members as shadow-bot sources, and records who each bot copied', async () => {
    for (const [id, code, group] of [['p1', 'P001', 'G01'], ['p2', 'P002', 'G01'], ['p3', 'P003', 'G01'], ['p4', 'P004', 'G02']]) {
      await postgres.query('INSERT INTO players (id, "displayName", "participantCode", "groupCode") VALUES ($1, $2, $2, $3)', [id, code, group]);
    }
    const snapshot = (addition: number) => ({
      mastery: { Addition: addition }, attempts: { Addition: 3 }, responseTimesMs: [5_000, 9_000],
    });
    await persistence.persistSnapshot('p1', snapshot(0.5));
    await persistence.persistSnapshot('p3', snapshot(0.3));
    await persistence.persistSnapshot('p2', snapshot(0.9));
    await persistence.persistSnapshot('p4', snapshot(0.7));

    // P001 plays alone: the bots copy P002 and P003, in code order, never P004 from another group.
    const sources = await persistence.loadShadowSources('G01', ['p1']);
    expect(sources.map((source) => source.participantCode)).toEqual(['P002', 'P003']);
    expect(sources[0]).toEqual({
      participantCode: 'P002', priors: { mastery: { Addition: 0.9 }, attempts: { Addition: 3 } },
      responseTimesMs: [5_000, 9_000],
    });

    const { state, scores } = makeFinishedFixture();
    state.study = { mode: 'SOLO', groupCode: 'G01', groupSize: 3, session: 1, orderPosition: 1 };
    state.players[1] = { ...state.players[1], isBot: true, playerId: 'bot_1', name: 'Bot Ali', shadow: { of: 'P002', responseTimesMs: [5_000] } };
    await persistence.persistGameStart({ state: { ...state, phase: 'PLAYING' } });
    expect((await postgres.query('SELECT "shadowOf" FROM game_players ORDER BY "turnOrder"')).rows)
      .toEqual([{ shadowOf: null }, { shadowOf: 'P002' }]);
    await persistence.persistGameResult({ state, scores, endedAt: new Date().toISOString() });
    expect((await postgres.query('SELECT "shadowOf" FROM game_players ORDER BY "turnOrder"')).rows)
      .toEqual([{ shadowOf: null }, { shadowOf: 'P002' }]);
  });

  it('saves each pupil’s waiting time with the result, closing a wait still open at the end', async () => {
    const { state, scores } = makeFinishedFixture();
    const endedAt = new Date('2026-11-27T03:00:30Z');
    state.players[0] = { ...state.players[0], waiting: { totalMs: 40_000, longestMs: 15_000, since: null } };
    // Still waiting when the game ended: 20 s more, which is also the longest wait.
    state.players[1] = { ...state.players[1], waiting: { totalMs: 30_000, longestMs: 12_000, since: endedAt.getTime() - 20_000 } };
    state.players.push({ ...state.players[1], id: 'seat-3', playerId: 'bot_1', name: 'Bot Ali', isBot: true, waiting: undefined });
    await persistence.persistGameResult({ state, scores, endedAt: endedAt.toISOString() });

    expect((await postgres.query('SELECT "waitTotalMs", "waitLongestMs" FROM game_players ORDER BY "turnOrder"')).rows).toEqual([
      { waitTotalMs: 40_000, waitLongestMs: 15_000 },
      { waitTotalMs: 50_000, waitLongestMs: 20_000 },
      { waitTotalMs: null, waitLongestMs: null },
    ]);
  });

  it('exports study data only: study games and the training round, never normal play', async () => {
    await postgres.query(`UPDATE players SET "participantCode" = 'P001', "groupCode" = 'G01', "yearGroup" = 5 WHERE id = 'db-player-1'`);
    await postgres.query(`INSERT INTO study_groups (code, session, "firstMode") VALUES ('G01', 1, 'SOLO')`);
    await persistence.persistSnapshot('db-player-1', { mastery: { Addition: 0.9 }, attempts: { Addition: 3 }, responseTimesMs: [5_000] });

    const study = makeGameState({ dbGameId: 'db-study-game' });
    study.study = { mode: 'SOLO', groupCode: 'G01', groupSize: 3, session: 1, orderPosition: 1 };
    study.players[1] = { ...study.players[1], isBot: true, playerId: 'bot_1', name: 'Bot Ali', shadow: { of: 'P002', responseTimesMs: [5_000] } };
    await persistence.persistGameStart({ state: study });
    await persistence.persistGameStart({ state: makeGameState({ dbGameId: 'db-normal-game' }) });

    await persistence.persistAttempt(event('attempt-warmup', {
      dbGameId: null, challenge: makePrivateChallenge({ id: 'warm', context: 'WARMUP' }) }));
    await persistence.persistAttempt(event('attempt-study', {
      dbGameId: 'db-study-game', challenge: makePrivateChallenge({ id: 'study', context: 'SMART_BUY' }) }));
    await persistence.persistAttempt(event('attempt-normal', {
      dbGameId: 'db-normal-game', challenge: makePrivateChallenge({ id: 'normal', context: 'SMART_BUY' }) }));
    await database.saveFeedback('db-player-1', {
      gameRef: 'db-study-game', itemsVersion: 'placeholder-v1', enjoy: [5, 4, 4, 3], playAgain: 'YES',
      ratings: { Overall: 'JUST_RIGHT' }, preference: null,
    });

    const rows = await database.studyExportRows();
    expect(rows.games.map((game) => game.id)).toEqual(['db-study-game']);
    expect(rows.gamePlayers).toHaveLength(2);
    expect(rows.gamePlayers.map((seat) => seat.shadowOf)).toEqual([null, 'P002']);
    expect(rows.gamePlayers[0]).toHaveProperty('waitTotalMs');
    expect(rows.gamePlayers[0]).toHaveProperty('waitLongestMs');
    // The training round (no game) and the study game, but not normal play.
    expect(rows.attempts.map((attempt) => attempt.context).sort()).toEqual(['SMART_BUY', 'WARMUP']);
    expect(rows.attempts.every((attempt) => attempt.participantCode === 'P001')).toBe(true);
    expect(rows.participants).toEqual([expect.objectContaining({ participantCode: 'P001', groupCode: 'G01' })]);
    expect(rows.snapshots).toHaveLength(1);
    expect(rows.feedback).toEqual([expect.objectContaining({ participantCode: 'P001', mode: 'SOLO', enjoy1: 5 })]);
    expect(rows.groups).toEqual([expect.objectContaining({ code: 'G01', firstMode: 'SOLO' })]);
  });

  it('saves a training answer with the WARMUP context and no game', async () => {
    const training = event('synthetic-training-answer', {
      dbGameId: null, challenge: makePrivateChallenge({ context: 'WARMUP' }),
      player: { playerId: 'db-player-1', isBot: false },
    });
    await persistence.persistAttempt(training);
    await persistence.persistAttempt(training);

    const rows = await postgres.query('SELECT context, "gameId", "isCorrect", "opportunityIndex" FROM question_attempts');
    expect(rows.rows).toEqual([{ context: 'WARMUP', gameId: null, isCorrect: true, opportunityIndex: 1 }]);
    // It is real evidence: mastery moves, as it does for an answer in a game.
    expect(await masteryRow()).toMatchObject({ pMastery: 0.55, attempts: 1, correct: 1 });
  });

  it('hands out participant codes in order, each with its own card key', async () => {
    const first = await database.createParticipants(3, 4);
    const second = await database.createParticipants(2, 6);

    expect(first.map((card) => card.participantCode)).toEqual(['P001', 'P002', 'P003']);
    expect(second.map((card) => card.participantCode)).toEqual(['P004', 'P005']);
    expect(first.every((card) => card.yearGroup === 4 && /^[A-Z2-9]{4}$/.test(card.accessKey))).toBe(true);
    expect(second.every((card) => card.yearGroup === 6)).toBe(true);

    const found = await database.findParticipantByCode('P004');
    expect(found).toMatchObject({
      displayName: 'P004', participantCode: 'P004', yearGroup: 6, accessKey: second[0].accessKey, username: null,
    });
    expect(await database.findParticipantByCode('P999')).toBeNull();
    // Normal profiles are untouched and carry no code.
    expect(await database.findPlayerById('db-player-1')).toMatchObject({ participantCode: null, yearGroup: null });
  });

  it('never gives two participants the same code when created at the same moment', async () => {
    const batches = await Promise.all([
      database.createParticipants(10, 4), database.createParticipants(10, 5), database.createParticipants(10, 6),
    ]);
    const codes = batches.flat().map((card) => card.participantCode);
    expect(new Set(codes).size).toBe(30);
    expect([...codes].sort()).toEqual(Array.from({ length: 30 }, (_, n) => `P${String(n + 1).padStart(3, '0')}`));
  });

  it('keeps counting past P999 without cutting the code short', async () => {
    await postgres.query(`INSERT INTO study_counters (name, value) VALUES ('participant', 998)`);
    const cards = await database.createParticipants(3, 4);
    expect(cards.map((card) => card.participantCode)).toEqual(['P999', 'P1000', 'P1001']);
  });

  it('uses the existing identity columns and unique username constraint safely', async () => {
    const guest = await database.createGuest("Ha'na", 'car');
    expect(guest).toMatchObject({ displayName: "Ha'na", role: 'PLAYER', isClaimed: false, pinHash: null });
    await database.claimPlayer(guest.id, 'hana', 'synthetic-hash');
    expect(await database.findPlayerByUsername('hana')).toMatchObject({ id: guest.id, pinHash: 'synthetic-hash' });
    await expect(database.claimPlayer('db-player-2', 'hana', 'another-hash')).rejects.toMatchObject({ code: '23505' });
    expect(await database.updateProfile(guest.id, { displayName: 'Aina' })).toMatchObject({
      id: guest.id, displayName: 'Aina', avatar: 'car', username: 'hana', isClaimed: true,
    });
    expect(await database.touchPlayer(guest.id)).toMatchObject({ id: guest.id });
    expect(await database.findPlayerById('synthetic-absent')).toBeNull();
  });

  it('saves a Speed Duel answer’s speed with the question, and loads study answers for the class factor', async () => {
    await persistence.persistSnapshot('db-player-1', { mastery: {}, attempts: {}, responseTimesMs: [6_000, 8_000] });
    const studyGame = makeGameState();
    studyGame.study = { mode: 'MULTI', groupCode: 'G01', groupSize: 3, session: 1, orderPosition: 1 };
    await persistence.persistGameStart({ state: { ...studyGame, phase: 'PLAYING' } });
    const freeGame = makeGameState();
    await persistence.persistGameStart({ state: { ...freeGame, phase: 'PLAYING' } });

    const answer = (id: string, game: typeof studyGame, overrides: Partial<AttemptRecord> = {}): DurableAttemptEvent => ({
      id, answeredAt: new Date().toISOString(),
      record: {
        player: studyGame.players[0], dbGameId: game.dbGameId, challenge: makePrivateChallenge({ difficulty: 2, timeLimit: 45 }),
        selectedIndex: 1, timeMs: 20_000, previousMastery: 0.4, newMastery: 0.55, isCorrect: true, ...overrides,
      },
    });
    await persistence.persistAttempt(answer('duel', studyGame, {
      challenge: makePrivateChallenge({ difficulty: 2, timeLimit: 45, context: 'MATH_DUEL' }),
      speedDuel: { usualMs: 14_000, ratio: 1.429, coins: 9, result: 'WON' },
    }));
    // Not used for the class factor: a hinted answer, a timeout, and a free-play answer.
    await persistence.persistAttempt(answer('hinted', studyGame, { challenge: makePrivateChallenge({ difficulty: 2, timeLimit: 45, hintRequestedAt: 1 }) }));
    await persistence.persistAttempt(answer('late', studyGame, { selectedIndex: null }));
    await persistence.persistAttempt(answer('free', freeGame));

    const saved = (await postgres.query<{ questionData: { speedDuel?: unknown } }>(
      'SELECT "questionData" FROM question_attempts WHERE id = $1', ['duel'])).rows[0];
    expect(saved.questionData.speedDuel).toEqual({ usualMs: 14_000, ratio: 1.429, coins: 9, result: 'WON' });

    expect(await persistence.loadSpeedSamples()).toEqual([
      { trainingTimesMs: [6_000, 8_000], difficulty: 2, timeLimitSeconds: 45, timeMs: 20_000 },
    ]);
  });
  it('loads each player’s most recent in-time, unhinted answers for their free-play speed', async () => {
    const game = makeGameState();
    const answer = (id: string, playerIndex: number, minutesAgo: number, overrides: Partial<AttemptRecord> = {}): DurableAttemptEvent => ({
      id, answeredAt: new Date(Date.UTC(2026, 11, 1, 10, 60 - minutesAgo)).toISOString(),
      record: {
        player: { ...game.players[playerIndex], playerId: `db-player-${playerIndex + 1}` }, dbGameId: game.dbGameId,
        challenge: makePrivateChallenge({ difficulty: 2, timeLimit: 45 }), selectedIndex: 1, timeMs: 1_000 * minutesAgo,
        previousMastery: 0.4, newMastery: 0.5, isCorrect: true, ...overrides,
      },
    });
    for (let n = 1; n <= 32; n++) await persistence.persistAttempt(answer(`p1-${n}`, 0, n));
    await persistence.persistAttempt(answer('p1-hinted', 0, 0, { timeMs: 777, challenge: makePrivateChallenge({ difficulty: 2, timeLimit: 45, hintRequestedAt: 1 }) }));
    await persistence.persistAttempt(answer('p1-late', 0, 0, { timeMs: 888, selectedIndex: null }));
    await persistence.persistAttempt(answer('p2-one', 1, 5));

    const history = await persistence.loadSpeedHistory(['db-player-1', 'db-player-2', 'db-player-absent']);
    const first = history.get('db-player-1')!;
    // The 30 newest of 32, never the hinted or timed-out answers.
    expect(first).toHaveLength(30);
    expect(first.map((s) => s.timeMs).sort((a, b) => a - b)).toEqual(Array.from({ length: 30 }, (_, i) => 1_000 * (i + 1)));
    expect(first[0].timeLimitSeconds).toBe(45);
    expect(history.get('db-player-2')).toEqual([{ timeMs: 5_000, timeLimitSeconds: 45 }]);
    expect(history.has('db-player-absent')).toBe(false);
    expect((await persistence.loadSpeedHistory([])).size).toBe(0);
  });
});
