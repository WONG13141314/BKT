import { neon } from '@neondatabase/serverless';
import { applyForgetting } from '../bkt/bkt.engine';
import {
  buildAttemptData, gameEndReason, isRecordablePlayer, savedSeatName,
} from '../features/game/game.persistence.shared';
import type { AttemptRecord, PlayerPriors, ShadowSource } from '../features/game/game.persistence.types';
import type { FinalScore, GameState } from '../features/game/game.types';
import { waitingTotals } from '../features/game/engine/waiting';
import type { SpeedHistorySample, SpeedSample } from '../features/game/engine/speed';
import { QUESTION_TIME_LIMITS } from '../features/game/game.constants';
import {
  groupCode, groupSizes, newAccessKey, type FeedbackInput, type GameMode, type StudyFacts,
} from '../features/study/study';
import type { TrainingSnapshot } from '../features/study/training';
import type { StudyExportRows } from '../features/study/export';
import { fromLadderRecord, type LadderState, type Level, type LevelMeter } from '../bkt/ladder';

export interface SqlStatement {
  text: string;
  values: unknown[];
}

/** Small injection point for isolated SQL tests; production uses Neon's HTTP driver. */
export interface SqlExecutor {
  query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<T[]>;
  transaction(statements: SqlStatement[]): Promise<Record<string, unknown>[][]>;
}

async function withQueryTimeout<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try { return await run(controller.signal); }
  finally {
    // A completed query must not leave a JS timer preventing room hibernation.
    clearTimeout(timer);
  }
}

export function createSqlExecutor(connectionString: string): SqlExecutor {
  const sql = neon(connectionString);
  return {
    async query<T>(text: string, values: unknown[] = []): Promise<T[]> {
      return withQueryTimeout(async (signal) => await sql.query(text, values, {
        fetchOptions: { signal },
      }) as T[]);
    },
    async transaction(statements) {
      return withQueryTimeout(async (signal) => await sql.transaction(
        statements.map(({ text, values }) => sql.query(text, values)),
        {
          isolationLevel: 'ReadCommitted',
          fetchOptions: { signal },
        },
      ));
    },
  };
}

export interface DatabasePlayer {
  id: string;
  displayName: string;
  avatar: string;
  role: string;
  isClaimed: boolean;
  username: string | null;
  pinHash: string | null;
  /** Study participants only; null for everyone else. */
  participantCode: string | null;
  yearGroup: number | null;
}

/** One row of the researcher's table: a pupil and how far they have got. */
export interface ParticipantProgress extends ParticipantCard {
  groupCode: string | null;
  trained: boolean;
  gamesFinished: number;
  feedbackGiven: number;
}

export interface StudyOverview {
  participants: ParticipantProgress[];
  groups: Array<{ code: string; session: number; firstMode: GameMode }>;
}

/** What a researcher prints on a pupil's card. */
export interface ParticipantCard {
  participantCode: string;
  accessKey: string;
  yearGroup: number;
}

const PLAYER_COLUMNS =
  'id, "displayName", avatar, role, "isClaimed", username, "pinHash", "participantCode", "yearGroup"';

/** Uses the existing Prisma-managed schema without generating an edge Prisma client. */
export class CloudflareDatabase {
  readonly sql: SqlExecutor;

  constructor(connectionString: string, executor?: SqlExecutor) {
    this.sql = executor ?? createSqlExecutor(connectionString);
  }

  async findPlayerById(id: string): Promise<DatabasePlayer | null> {
    const rows = await this.sql.query<DatabasePlayer>(
      `SELECT ${PLAYER_COLUMNS} FROM players WHERE id = $1`, [id],
    );
    return rows[0] ?? null;
  }

  async findPlayerByUsername(username: string): Promise<DatabasePlayer | null> {
    const rows = await this.sql.query<DatabasePlayer>(
      `SELECT ${PLAYER_COLUMNS} FROM players WHERE username = $1`, [username],
    );
    return rows[0] ?? null;
  }

  async createGuest(displayName: string, avatar: string): Promise<DatabasePlayer> {
    const rows = await this.sql.query<DatabasePlayer>(
      `INSERT INTO players (id, "displayName", avatar) VALUES ($1, $2, $3)
       RETURNING ${PLAYER_COLUMNS}`, [crypto.randomUUID(), displayName, avatar],
    );
    return rows[0];
  }

  async touchPlayer(id: string): Promise<DatabasePlayer | null> {
    const rows = await this.sql.query<DatabasePlayer>(
      `UPDATE players SET "lastSeenAt" = CURRENT_TIMESTAMP WHERE id = $1
       RETURNING ${PLAYER_COLUMNS}`, [id],
    );
    return rows[0] ?? null;
  }

  async claimPlayer(id: string, username: string, pinHash: string): Promise<DatabasePlayer | null> {
    const rows = await this.sql.query<DatabasePlayer>(
      `UPDATE players SET username = $2, "pinHash" = $3, "isClaimed" = true
       WHERE id = $1 RETURNING ${PLAYER_COLUMNS}`, [id, username, pinHash],
    );
    return rows[0] ?? null;
  }

  async updateProfile(
    id: string, data: { displayName?: string; avatar?: string },
  ): Promise<DatabasePlayer | null> {
    const rows = await this.sql.query<DatabasePlayer>(
      `UPDATE players SET "displayName" = COALESCE($2::text, "displayName"),
         avatar = COALESCE($3::text, avatar)
       WHERE id = $1 RETURNING ${PLAYER_COLUMNS}`,
      [id, data.displayName ?? null, data.avatar ?? null],
    );
    return rows[0] ?? null;
  }

  /**
   * Create study participants with the next free codes (P001, P002 …).
   *
   * One statement takes the numbers and writes the rows, so two researchers
   * creating participants at the same moment can never receive the same code.
   * A participant row holds its code as the display name: no real name exists
   * anywhere in the database.
   */
  async createParticipants(count: number, yearGroup: number): Promise<ParticipantCard[]> {
    const ids = Array.from({ length: count }, () => crypto.randomUUID());
    const keys = Array.from({ length: count }, () => newAccessKey());
    const rows = await this.sql.query<ParticipantCard>(
      `WITH counter AS (
         INSERT INTO study_counters (name, value) VALUES ('participant', $1)
         ON CONFLICT (name) DO UPDATE SET value = study_counters.value + $1
         RETURNING value
       ), numbered AS (
         SELECT item.id, item.key, (counter.value - $1 + item.n)::text AS number
         FROM counter, unnest($3::text[], $4::text[]) WITH ORDINALITY AS item(id, key, n)
       )
       INSERT INTO players (id, "displayName", "participantCode", "accessKey", "yearGroup")
       SELECT id, 'P' || lpad(number, greatest(3, length(number)), '0'),
         'P' || lpad(number, greatest(3, length(number)), '0'), key, $2
       FROM numbered
       RETURNING "participantCode", "accessKey", "yearGroup"`,
      [count, yearGroup, ids, keys],
    );
    return rows
      .map((row) => ({ ...row, yearGroup: Number(row.yearGroup) }))
      .sort((a, b) => a.participantCode.localeCompare(b.participantCode, 'en', { numeric: true }));
  }

  /** Everything the researcher's page shows: every pupil, their group and their progress. */
  /**
   * Every study table the analysis needs (plan #18), as raw rows. Study data
   * only: study games, their seats and feedback, and each participant's
   * training-round and study-game answers. Pupils appear by code only.
   */
  async studyExportRows(): Promise<StudyExportRows> {
    const q = (text: string) => this.sql.query<Record<string, unknown>>(text);
    const [participants, groups, groupChanges, games, gamePlayers, attempts, snapshots, feedback] = await Promise.all([
      q(`SELECT p."participantCode", p."yearGroup", p."groupCode", p."createdAt",
           EXISTS (SELECT 1 FROM study_snapshots s WHERE s."playerId" = p.id) AS "trainingComplete"
         FROM players p WHERE p."participantCode" IS NOT NULL`),
      q('SELECT code, session, "firstMode", "createdAt" FROM study_groups ORDER BY code'),
      q(`SELECT "participantCode", "fromGroup", "toGroup", note, "createdAt"
         FROM study_group_changes ORDER BY "createdAt"`),
      q(`SELECT id, "roomCode", mode, "groupCode", "groupSize", session, "orderPosition", status,
           "createdAt", "endedAt", "endReason", round, "maxRounds"
         FROM games WHERE "isStudy" = true ORDER BY "createdAt", id`),
      q(`SELECT seat."gameId", seat."turnOrder", p."participantCode", seat."isBot", seat."shadowOf", seat.rank,
           seat."finalCash", seat."finalNetWorth", seat."totalCorrect", seat."totalQuestions", seat."awayAtEnd",
           seat."waitTotalMs", seat."waitLongestMs"
         FROM game_players seat JOIN games game ON game.id = seat."gameId"
         LEFT JOIN players p ON p.id = seat."playerId"
         WHERE game."isStudy" = true ORDER BY game."createdAt", seat."gameId", seat."turnOrder"`),
      q(`SELECT a.id, p."participantCode", a."gameId", a.context, skill.name AS skill, a.difficulty, a."questionData",
           a."correctAnswer", a."selectedAnswer", a."isCorrect", a."timedOut", a."timeMs", a."hintLevel",
           a."pMasteryBefore", a."pMasteryAfter", a."predictedPCorrect", a."opportunityIndex", a."answeredAt"
         FROM question_attempts a
         JOIN players p ON p.id = a."playerId"
         JOIN skills skill ON skill.id = a."skillId"
         LEFT JOIN games game ON game.id = a."gameId"
         WHERE p."participantCode" IS NOT NULL AND (a."gameId" IS NULL OR game."isStudy" = true)
         ORDER BY p."participantCode", a."answeredAt", a.id`),
      q(`SELECT p."participantCode", s.mastery, s.attempts, s."responseTimesMs", s."createdAt"
         FROM study_snapshots s JOIN players p ON p.id = s."playerId"
         WHERE p."participantCode" IS NOT NULL`),
      q(`SELECT p."participantCode", f."gameId", game.mode, game."orderPosition", f."itemsVersion",
           f.enjoy1, f.enjoy2, f.enjoy3, f.enjoy4, f."playAgain", f.ratings, f.preference, f."createdAt"
         FROM study_feedback f JOIN players p ON p.id = f."playerId"
         LEFT JOIN games game ON game.id = f."gameId"
         ORDER BY p."participantCode", game."orderPosition", f."createdAt"`),
    ]);
    return { participants, groups, groupChanges, games, gamePlayers, attempts, snapshots, feedback };
  }

  async studyOverview(): Promise<StudyOverview> {
    const participants = await this.sql.query<Record<string, unknown>>(
      `SELECT p."participantCode", p."accessKey", p."yearGroup", p."groupCode",
         EXISTS (SELECT 1 FROM study_snapshots s WHERE s."playerId" = p.id) AS trained,
         (SELECT count(*) FROM game_players seat JOIN games game ON game.id = seat."gameId"
          WHERE seat."playerId" = p.id AND game."isStudy" = true AND game.status = 'FINISHED') AS "gamesFinished",
         (SELECT count(*) FROM study_feedback f WHERE f."playerId" = p.id) AS "feedbackGiven"
       FROM players p WHERE p."participantCode" IS NOT NULL`,
    );
    const groups = await this.sql.query<{ code: string; session: number; firstMode: GameMode }>(
      'SELECT code, session, "firstMode" FROM study_groups ORDER BY code',
    );
    const yes = (value: unknown) => value === true || value === 't';
    return {
      participants: participants.map((row) => ({
        participantCode: String(row.participantCode), accessKey: String(row.accessKey ?? ''),
        yearGroup: Number(row.yearGroup), groupCode: (row.groupCode as string | null) ?? null,
        trained: yes(row.trained), gamesFinished: Number(row.gamesFinished), feedbackGiven: Number(row.feedbackGiven),
      })).sort((a, b) => a.participantCode.localeCompare(b.participantCode, 'en', { numeric: true })),
      groups: groups.map((group) => ({ ...group, session: Number(group.session) })),
    };
  }

  /**
   * Put every pupil who has no group into groups of four (three when needed,
   * never two), in a random order. The first game alternates between the two
   * modes from one group to the next, so the order of play is balanced.
   * Returns the new group codes, or null when the pupils cannot be split.
   */
  async createGroups(session: number, random: () => number = Math.random): Promise<string[] | null> {
    const waiting = (await this.sql.query<{ id: string }>(
      'SELECT id FROM players WHERE "participantCode" IS NOT NULL AND "groupCode" IS NULL',
    )).map((row) => row.id);
    const sizes = groupSizes(waiting.length);
    if (!sizes) return null;
    for (let i = waiting.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [waiting[i], waiting[j]] = [waiting[j], waiting[i]];
    }
    const [{ value }] = await this.sql.query<{ value: number }>(
      `INSERT INTO study_counters (name, value) VALUES ('group', $1)
       ON CONFLICT (name) DO UPDATE SET value = study_counters.value + $1 RETURNING value`, [sizes.length],
    );
    const first = Number(value) - sizes.length + 1;
    // Which mode leads is itself random, so the odd group out is not always the same mode.
    const lead = random() < 0.5 ? 0 : 1;
    const statements: SqlStatement[] = [];
    const codes: string[] = [];
    let taken = 0;
    sizes.forEach((size, index) => {
      const code = groupCode(first + index);
      codes.push(code);
      statements.push({
        text: 'INSERT INTO study_groups (code, session, "firstMode") VALUES ($1, $2, $3::"GameMode")',
        values: [code, session, (index + lead) % 2 === 0 ? 'SOLO' : 'MULTI'],
      });
      statements.push({
        text: 'UPDATE players SET "groupCode" = $1 WHERE id = ANY($2::text[])',
        values: [code, waiting.slice(taken, taken + size)],
      });
      taken += size;
    });
    await this.sql.transaction(statements);
    return codes;
  }

  /**
   * Move a pupil to another group (or out of every group) and keep a record of
   * it. Returns false when the pupil or the group does not exist.
   */
  async moveParticipant(participantCode: string, toGroup: string | null, note?: string): Promise<boolean> {
    const results = await this.sql.transaction([
      {
        text: `INSERT INTO study_group_changes (id, "participantCode", "fromGroup", "toGroup", note)
          SELECT $1, p."participantCode", p."groupCode", $3, $4 FROM players p
          WHERE p."participantCode" = $2
            AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM study_groups g WHERE g.code = $3))
          RETURNING id`,
        values: [crypto.randomUUID(), participantCode, toGroup, note ?? null],
      },
      {
        text: `UPDATE players SET "groupCode" = $2 WHERE "participantCode" = $1
          AND ($2::text IS NULL OR EXISTS (SELECT 1 FROM study_groups g WHERE g.code = $2))`,
        values: [participantCode, toGroup],
      },
    ]);
    return results[0].length === 1;
  }

  /** What is known about one pupil's place in the study, for deciding their next step. */
  async studyFacts(playerId: string): Promise<StudyFacts | null> {
    const [me] = await this.sql.query<{ participantCode: string | null; groupCode: string | null; trained: unknown }>(
      `SELECT p."participantCode", p."groupCode",
         EXISTS (SELECT 1 FROM study_snapshots s WHERE s."playerId" = p.id) AS trained
       FROM players p WHERE p.id = $1`, [playerId],
    );
    if (!me?.participantCode) return null;
    const yes = (value: unknown) => value === true || value === 't';
    const facts: StudyFacts = {
      participantCode: me.participantCode, trained: yes(me.trained), group: null, finishedPositions: [], roomCodes: {},
    };
    if (!me.groupCode) return facts;
    const [group] = await this.sql.query<{ code: string; session: number; firstMode: GameMode }>(
      'SELECT code, session, "firstMode" FROM study_groups WHERE code = $1', [me.groupCode],
    );
    if (!group) return facts;
    const members = await this.sql.query<{ participantCode: string; trained: unknown }>(
      `SELECT p."participantCode", EXISTS (SELECT 1 FROM study_snapshots s WHERE s."playerId" = p.id) AS trained
       FROM players p WHERE p."groupCode" = $1`, [group.code],
    );
    const finished = await this.sql.query<{ orderPosition: number }>(
      `SELECT DISTINCT game."orderPosition" FROM game_players seat JOIN games game ON game.id = seat."gameId"
       WHERE seat."playerId" = $1 AND game."isStudy" = true AND game.status = 'FINISHED'
         AND game."groupCode" = $2 AND game.session = $3`, [playerId, group.code, group.session],
    );
    const rooms = await this.sql.query<{ orderPosition: number; roomCode: string }>(
      'SELECT "orderPosition", "roomCode" FROM study_rooms WHERE "groupCode" = $1', [group.code],
    );
    facts.group = {
      code: group.code, session: Number(group.session), firstMode: group.firstMode,
      members: members.map((member) => member.participantCode)
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
      trainedCount: members.filter((member) => yes(member.trained)).length,
    };
    facts.finishedPositions = finished.map((row) => Number(row.orderPosition));
    facts.roomCodes = Object.fromEntries(rooms.map((room) => [Number(room.orderPosition), room.roomCode]));
    return facts;
  }

  /** Remember which room a group's classmates game is in. A newer room replaces an older one. */
  async saveStudyRoom(group: string, orderPosition: number, roomCode: string): Promise<void> {
    await this.sql.query(
      `INSERT INTO study_rooms ("groupCode", "orderPosition", "roomCode") VALUES ($1, $2, $3)
       ON CONFLICT ("groupCode", "orderPosition") DO UPDATE SET "roomCode" = EXCLUDED."roomCode",
         "createdAt" = CURRENT_TIMESTAMP`, [group, orderPosition, roomCode],
    );
  }

  /**
   * Save a pupil's feedback on one study game. Returns false when this player
   * was not a pupil in that game. The first answer is kept: sending it twice,
   * or again after a reload, changes nothing.
   */
  async saveFeedback(playerId: string, feedback: FeedbackInput): Promise<boolean> {
    const rows = await this.sql.query<{ known: boolean }>(
      `WITH seat AS (
         SELECT seat."gameId" FROM game_players seat JOIN games game ON game.id = seat."gameId"
         WHERE seat."gameId" = $2 AND seat."playerId" = $3 AND game."isStudy" = true
       ), saved AS (
         INSERT INTO study_feedback
           (id, "gameId", "playerId", "itemsVersion", enjoy1, enjoy2, enjoy3, enjoy4,
            "playAgain", ratings, preference)
         SELECT $1, seat."gameId", $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11 FROM seat
         ON CONFLICT ("gameId", "playerId") DO NOTHING
       )
       SELECT EXISTS (SELECT 1 FROM seat) AS known`,
      [crypto.randomUUID(), feedback.gameRef, playerId, feedback.itemsVersion, ...feedback.enjoy,
        feedback.playAgain, JSON.stringify(feedback.ratings), feedback.preference ?? null],
    );
    return rows[0]?.known === true || (rows[0]?.known as unknown) === 't';
  }

  /** The participant and the key printed on their card, for sign-in. */
  async findParticipantByCode(code: string): Promise<(DatabasePlayer & { accessKey: string | null }) | null> {
    const rows = await this.sql.query<DatabasePlayer & { accessKey: string | null }>(
      `SELECT ${PLAYER_COLUMNS}, "accessKey" FROM players WHERE "participantCode" = $1`, [code],
    );
    return rows[0] ?? null;
  }
}

export interface DurableAttemptEvent {
  /** Stable across outbox retries; also the existing question_attempts primary key. */
  id: string;
  record: AttemptRecord;
  answeredAt: string;
}

export interface DurableGameResultEvent {
  state: GameState;
  scores: FinalScore[];
  endedAt: string;
}

export interface DurableGameStartEvent {
  state: GameState;
}

/** The columns that say what kind of game this was. All empty for normal play. */
function studyColumns(state: GameState): unknown[] {
  const study = state.study;
  return [!!study, study?.mode ?? null, study?.groupCode ?? null, study?.groupSize ?? null,
    study?.session ?? null, study?.orderPosition ?? null];
}

export class CloudflarePersistence {
  readonly sql: SqlExecutor;

  constructor(connectionString: string, executor?: SqlExecutor) {
    this.sql = executor ?? createSqlExecutor(connectionString);
  }

  async loadPriors(playerIds: string[]): Promise<Map<string, PlayerPriors>> {
    const result = new Map<string, PlayerPriors>();
    if (playerIds.length === 0) return result;
    const rows = await this.sql.query<{
      playerId: string; skillName: string; pMastery: number;
      lastPracticedAt: Date | string | null; independentAttempts: number | string;
      ladderAfter: unknown;
    }>(
      `SELECT m."playerId", s.name AS "skillName", m."pMastery",
         m."lastPracticedAt" AT TIME ZONE 'UTC' AS "lastPracticedAt",
         (SELECT count(*) FROM question_attempts a
          WHERE a."playerId" = m."playerId" AND a."skillId" = m."skillId"
            AND a."timedOut" = false AND a."hintLevel" = 0) AS "independentAttempts",
         (SELECT a."questionData"->'ladder'->'after' FROM question_attempts a
          WHERE a."playerId" = m."playerId" AND a."skillId" = m."skillId"
            AND jsonb_typeof(a."questionData"->'ladder'->'after') = 'object'
          ORDER BY a."answeredAt" DESC, a.id DESC LIMIT 1) AS "ladderAfter"
       FROM mastery_states m JOIN skills s ON s.id = m."skillId"
       WHERE m."playerId" = ANY($1::text[])`, [playerIds],
    );
    const now = new Date();
    const parsed = (value: unknown): unknown => (typeof value === 'string' ? JSON.parse(value) : value);
    for (const row of rows) {
      const priors = result.get(row.playerId) ?? { mastery: {}, attempts: {} };
      const practised = row.lastPracticedAt ? new Date(row.lastPracticedAt) : null;
      priors.mastery[row.skillName] = applyForgetting(row.pMastery, practised, now);
      priors.attempts[row.skillName] = Number(row.independentAttempts);
      // Ladder: the stored estimate is the current level's; its answer count and
      // the other levels come from the latest saved ladder.
      const saved = fromLadderRecord(parsed(row.ladderAfter));
      if (saved) {
        priors.attempts[row.skillName] = saved.attempts;
        priors.ladder = {
          ...priors.ladder,
          [row.skillName]: { ...saved.ladder, meters: forgetMeters(saved.ladder.meters, practised, now) },
        };
      }
      result.set(row.playerId, priors);
    }
    return result;
  }

  /**
   * Each pupil's placement from the training round: the ladder saved with their
   * last training answer for each skill. Training is finished before a snapshot
   * exists, so these answers never change afterwards.
   */
  private async loadTrainingLadders(playerIds: string[]): Promise<Map<string, LadderState>> {
    const result = new Map<string, LadderState>();
    if (playerIds.length === 0) return result;
    const rows = await this.sql.query<{ playerId: string; skillName: string; ladderAfter: unknown }>(
      `SELECT DISTINCT ON (a."playerId", a."skillId") a."playerId", s.name AS "skillName",
         a."questionData"->'ladder'->'after' AS "ladderAfter"
         FROM question_attempts a JOIN skills s ON s.id = a."skillId"
        WHERE a."playerId" = ANY($1::text[]) AND a.context = 'WARMUP'
          AND jsonb_typeof(a."questionData"->'ladder'->'after') = 'object'
        ORDER BY a."playerId", a."skillId", a."answeredAt" DESC, a.id DESC`, [playerIds],
    );
    for (const row of rows) {
      const saved = fromLadderRecord(typeof row.ladderAfter === 'string' ? JSON.parse(row.ladderAfter) : row.ladderAfter);
      if (!saved) continue;
      result.set(row.playerId, { ...result.get(row.playerId), [row.skillName]: saved.ladder });
    }
    return result;
  }

  /**
   * Keep the estimates a pupil ended the training round with. Written once:
   * a repeat leaves the first snapshot as it is.
   */
  async persistSnapshot(playerId: string, snapshot: TrainingSnapshot): Promise<void> {
    await this.sql.query(
      `INSERT INTO study_snapshots (id, "playerId", mastery, attempts, "responseTimesMs")
       VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb)
       ON CONFLICT ("playerId") DO NOTHING`,
      [crypto.randomUUID(), playerId, JSON.stringify(snapshot.mastery),
        JSON.stringify(snapshot.attempts), JSON.stringify(snapshot.responseTimesMs)],
    );
  }

  /** Snapshots by player. A pupil who has not finished the training round is absent. */
  async loadSnapshots(playerIds: string[]): Promise<Map<string, TrainingSnapshot>> {
    const result = new Map<string, TrainingSnapshot>();
    if (playerIds.length === 0) return result;
    const rows = await this.sql.query<{ playerId: string } & Record<keyof TrainingSnapshot, unknown>>(
      `SELECT "playerId", mastery, attempts, "responseTimesMs" FROM study_snapshots
       WHERE "playerId" = ANY($1::text[])`, [playerIds],
    );
    // The HTTP driver can hand JSON back as text.
    const parsed = <T>(value: unknown): T => (typeof value === 'string' ? JSON.parse(value) : value) as T;
    const ladders = await this.loadTrainingLadders(rows.map((row) => row.playerId));
    for (const row of rows) {
      const ladder = ladders.get(row.playerId);
      result.set(row.playerId, {
        mastery: parsed(row.mastery), attempts: parsed(row.attempts), responseTimesMs: parsed(row.responseTimesMs),
        ...(ladder ? { ladder } : {}),
      });
    }
    return result;
  }

  /**
   * Every study pupil's unhinted, in-time in-game answer with their training
   * times, for the Speed Duel's class factor (see engine/speed.ts).
   */
  async loadSpeedSamples(): Promise<SpeedSample[]> {
    const rows = await this.sql.query<{ difficulty: number; timeMs: number; questionData: unknown; responseTimesMs: unknown }>(
      `SELECT a.difficulty, a."timeMs", a."questionData", s."responseTimesMs"
         FROM question_attempts a
         JOIN games game ON game.id = a."gameId" AND game."isStudy" = true
         JOIN study_snapshots s ON s."playerId" = a."playerId"
        WHERE a."timedOut" = false AND a."hintLevel" = 0 AND a."timeMs" > 0`,
    );
    const parsed = <T>(value: unknown): T => (typeof value === 'string' ? JSON.parse(value) : value) as T;
    return rows.flatMap((row) => {
      const difficulty = Number(row.difficulty);
      if (difficulty !== 1 && difficulty !== 2 && difficulty !== 3) return [];
      const limit = parsed<{ timingPolicy?: { timeLimitSeconds?: number } }>(row.questionData)?.timingPolicy?.timeLimitSeconds;
      return [{
        trainingTimesMs: parsed<number[]>(row.responseTimesMs) ?? [],
        difficulty,
        timeLimitSeconds: Number(limit ?? QUESTION_TIME_LIMITS[difficulty]),
        timeMs: Number(row.timeMs),
      }];
    });
  }

  /**
   * Each player's 30 most recent unhinted, in-time answers, for their free-play
   * Speed Duel starting point (see engine/speed.ts).
   */
  async loadSpeedHistory(playerIds: string[]): Promise<Map<string, SpeedHistorySample[]>> {
    const result = new Map<string, SpeedHistorySample[]>();
    if (playerIds.length === 0) return result;
    const rows = await this.sql.query<{ playerId: string; difficulty: number; timeMs: number; questionData: unknown }>(
      `SELECT "playerId", difficulty, "timeMs", "questionData" FROM (
         SELECT a."playerId", a.difficulty, a."timeMs", a."questionData",
           ROW_NUMBER() OVER (PARTITION BY a."playerId" ORDER BY a."answeredAt" DESC, a.id DESC) AS recent
         FROM question_attempts a
         WHERE a."playerId" = ANY($1::text[]) AND a."timedOut" = false AND a."hintLevel" = 0 AND a."timeMs" > 0
       ) latest WHERE recent <= 30`, [playerIds],
    );
    const parsed = <T>(value: unknown): T => (typeof value === 'string' ? JSON.parse(value) : value) as T;
    for (const row of rows) {
      const difficulty = Number(row.difficulty) as 1 | 2 | 3;
      const limit = parsed<{ timingPolicy?: { timeLimitSeconds?: number } }>(row.questionData)?.timingPolicy?.timeLimitSeconds;
      const sample = { timeMs: Number(row.timeMs), timeLimitSeconds: Number(limit ?? QUESTION_TIME_LIMITS[difficulty] ?? QUESTION_TIME_LIMITS[1]) };
      result.set(row.playerId, [...(result.get(row.playerId) ?? []), sample]);
    }
    return result;
  }

  /**
   * The training snapshots of a group's other members, for shadow bots, ordered
   * by participant code. Members with no snapshot yet are left out.
   */
  async loadShadowSources(groupCode: string, excludePlayerIds: string[]): Promise<ShadowSource[]> {
    const rows = await this.sql.query<{ playerId: string; participantCode: string } & Record<keyof TrainingSnapshot, unknown>>(
      `SELECT p.id AS "playerId", p."participantCode", s.mastery, s.attempts, s."responseTimesMs"
         FROM players p JOIN study_snapshots s ON s."playerId" = p.id
        WHERE p."groupCode" = $1 AND p."participantCode" IS NOT NULL AND NOT (p.id = ANY($2::text[]))
        ORDER BY p."participantCode"`, [groupCode, excludePlayerIds],
    );
    const parsed = <T>(value: unknown): T => (typeof value === 'string' ? JSON.parse(value) : value) as T;
    const ladders = await this.loadTrainingLadders(rows.map((row) => row.playerId));
    return rows.map((row) => {
      const ladder = ladders.get(row.playerId);
      return {
        participantCode: row.participantCode,
        priors: { mastery: parsed(row.mastery), attempts: parsed(row.attempts), ...(ladder ? { ladder } : {}) },
        responseTimesMs: parsed(row.responseTimesMs),
      };
    });
  }

  async persistAttempt(event: DurableAttemptEvent): Promise<void> {
    const { record, id } = event;
    if (!isRecordablePlayer(record.player)) return;
    const answeredAt = new Date(event.answeredAt);
    if (!Number.isFinite(answeredAt.getTime())) throw new Error('Invalid attempt receipt time');
    const data = buildAttemptData(record, '', 0, answeredAt);
    const hasEvidence = !data.timedOut && data.hintLevel === 0;

    // Lock and write are separate statements in one ReadCommitted transaction.
    // The second statement gets a fresh snapshot after any concurrent retry
    // releases the lock. Checking the attempt id gates BOTH the evidence row
    // and the mastery increment, including a retry after a lost HTTP response.
    const results = await this.sql.transaction([
      {
        text: 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        values: [`mathopoly:player:${record.player.playerId}`],
      },
      {
        text: `WITH skill AS (
          SELECT id FROM skills WHERE name = $3
        ), updated_mastery AS (
          INSERT INTO mastery_states
            (id, "playerId", "skillId", "pMastery", attempts, correct,
             "lastPracticedAt", "updatedAt")
          SELECT $4, $2, skill.id, $5, 1, $6, $7::timestamp, $8::timestamp FROM skill
          WHERE NOT EXISTS (SELECT 1 FROM question_attempts WHERE id = $1)
          ON CONFLICT ("playerId", "skillId") DO UPDATE SET
            "pMastery" = CASE WHEN $9::boolean THEN EXCLUDED."pMastery"
              ELSE mastery_states."pMastery" END,
            attempts = mastery_states.attempts + 1,
            correct = mastery_states.correct + EXCLUDED.correct,
            "lastPracticedAt" = CASE WHEN $9::boolean THEN EXCLUDED."lastPracticedAt"
              ELSE mastery_states."lastPracticedAt" END,
            "updatedAt" = EXCLUDED."updatedAt"
          RETURNING "skillId", attempts
        ), inserted_attempt AS (
          INSERT INTO question_attempts
            (id, "playerId", "skillId", "gameId", difficulty, context,
             "questionData", "correctAnswer", "selectedAnswer", "isCorrect",
             "timedOut", "timeMs", "hintLevel", "pMasteryBefore", "pMasteryAfter",
             "predictedPCorrect", "opportunityIndex", "answeredAt")
          SELECT $1, $2, m."skillId", $10, $11, $12, $13::jsonb, $14, $15, $16,
            $17, $18, $19, $20, $21, $22, m.attempts, $8::timestamp
          FROM updated_mastery m RETURNING id
        )
        SELECT EXISTS (SELECT 1 FROM skill) AS "skillExists",
          EXISTS (SELECT 1 FROM inserted_attempt) AS inserted`,
        values: [
          id, data.playerId, record.challenge.skillName, crypto.randomUUID(),
          // On the ladder the stored estimate follows the player to a new level.
          hasEvidence ? currentLevelMastery(record) : record.previousMastery,
          hasEvidence && record.isCorrect ? 1 : 0,
          hasEvidence ? answeredAt.toISOString() : null, answeredAt.toISOString(), hasEvidence,
          data.gameId, data.difficulty, data.context, JSON.stringify(data.questionData),
          data.correctAnswer, data.selectedAnswer, data.isCorrect, data.timedOut,
          data.timeMs, data.hintLevel, data.pMasteryBefore, data.pMasteryAfter,
          data.predictedPCorrect,
        ],
      },
    ]);
    if (results[1]?.[0]?.skillExists !== true) {
      throw new Error(`Missing seeded skill: ${record.challenge.skillName}`);
    }
  }

  /**
   * Write the game and its seats as the game starts.
   *
   * A game used to reach the database only when it finished, so one that was
   * interrupted left no trace. The row stays at PLAYING with no end reason
   * until `persistGameResult` completes it. Safe to repeat: a row that is
   * already there is left alone, so a late retry cannot undo a finished game.
   */
  async persistGameStart(event: DurableGameStartEvent): Promise<void> {
    const { state } = event;
    const statements: SqlStatement[] = [{
      text: `INSERT INTO games (id, "roomCode", status, round, "maxRounds", "createdAt",
          "isStudy", mode, "groupCode", "groupSize", session, "orderPosition")
        VALUES ($1, $2, 'PLAYING', $3, $4, $5::timestamp, $6, $7::"GameMode", $8, $9, $10, $11)
        ON CONFLICT (id) DO NOTHING`,
      values: [state.dbGameId, state.id.replace(/^game_/, ''), state.round, state.maxRounds,
        new Date(state.gameStartTime).toISOString(), ...studyColumns(state)],
    }];
    for (const [index, player] of state.players.entries()) {
      statements.push({
        text: `INSERT INTO game_players (id, "gameId", "playerId", name, "isBot", color, "turnOrder", "shadowOf")
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          ON CONFLICT ("gameId", "turnOrder") DO NOTHING`,
        values: [crypto.randomUUID(), state.dbGameId, player.isBot ? null : player.playerId,
          savedSeatName(player), player.isBot, player.color, index, player.shadow?.of ?? null],
      });
    }
    await this.sql.transaction(statements);
  }

  async persistGameResult(event: DurableGameResultEvent): Promise<void> {
    const { state, scores } = event;
    const endedAt = new Date(event.endedAt);
    if (!Number.isFinite(endedAt.getTime())) throw new Error('Invalid game end time');
    const rankById = new Map(scores.map((score) => [score.playerId, score]));
    // A wait still open when the game ended is closed at the end time.
    const waits = new Map(state.players.map((player, index) => [index, waitingTotals(player, endedAt.getTime())]));
    // The start row is normally there already. The study columns are repeated
    // so the record is complete even if that earlier write never arrived.
    const statements: SqlStatement[] = [{
      text: `INSERT INTO games (id, "roomCode", status, round, "maxRounds", "createdAt", "endedAt",
          "endReason", "isStudy", mode, "groupCode", "groupSize", session, "orderPosition")
        VALUES ($1, $2, 'FINISHED', $3, $4, $5::timestamp, $6::timestamp, $7::"GameEndReason",
          $8, $9::"GameMode", $10, $11, $12, $13)
        ON CONFLICT (id) DO UPDATE SET status = 'FINISHED', round = EXCLUDED.round,
          "endedAt" = EXCLUDED."endedAt", "endReason" = EXCLUDED."endReason"`,
      values: [state.dbGameId, state.id.replace(/^game_/, ''), state.round, state.maxRounds,
        new Date(state.gameStartTime).toISOString(), endedAt.toISOString(),
        gameEndReason(state), ...studyColumns(state)],
    }];
    for (const [index, player] of state.players.entries()) {
      const score = rankById.get(player.id);
      statements.push({
        text: `INSERT INTO game_players
          (id, "gameId", "playerId", name, "isBot", color, "turnOrder", "finalCash",
           "finalNetWorth", rank, "totalCorrect", "totalQuestions", "awayAtEnd", "shadowOf",
           "waitTotalMs", "waitLongestMs")
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
          ON CONFLICT ("gameId", "turnOrder") DO UPDATE SET
            "playerId" = EXCLUDED."playerId", name = EXCLUDED.name, "isBot" = EXCLUDED."isBot",
            color = EXCLUDED.color, "finalCash" = EXCLUDED."finalCash",
            "finalNetWorth" = EXCLUDED."finalNetWorth", rank = EXCLUDED.rank,
            "totalCorrect" = EXCLUDED."totalCorrect", "totalQuestions" = EXCLUDED."totalQuestions",
            "awayAtEnd" = EXCLUDED."awayAtEnd", "shadowOf" = EXCLUDED."shadowOf",
            "waitTotalMs" = EXCLUDED."waitTotalMs", "waitLongestMs" = EXCLUDED."waitLongestMs"`,
        values: [crypto.randomUUID(), state.dbGameId, player.isBot ? null : player.playerId,
          savedSeatName(player), player.isBot, player.color, index, score?.cash ?? player.money,
          score?.netWorth ?? player.money, score?.rank ?? null,
          player.totalCorrect, player.totalQuestions, !player.isBot && player.autopilot === true,
          player.shadow?.of ?? null, waits.get(index)?.totalMs ?? null, waits.get(index)?.longestMs ?? null],
      });
    }
    await this.sql.transaction(statements);
  }
}

/** The estimate to store for the skill: the current level's after a ladder answer, else the answer's own. */
function currentLevelMastery(record: AttemptRecord): number {
  const after = record.ladderAfter;
  return after?.meters[after.level]?.p ?? record.newMastery;
}

/** Forgetting applies to every saved level, not only the current one. */
function forgetMeters(
  meters: Partial<Record<Level, LevelMeter>>,
  practised: Date | null,
  now: Date
): Partial<Record<Level, LevelMeter>> {
  return Object.fromEntries(Object.entries(meters).map(([level, meter]) =>
    [level, meter ? { ...meter, p: applyForgetting(meter.p, practised, now) } : meter])) as Partial<Record<Level, LevelMeter>>;
}
