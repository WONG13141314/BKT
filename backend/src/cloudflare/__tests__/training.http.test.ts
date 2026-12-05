import jwt from 'jsonwebtoken';
import { claimedPlayerId, handleTrainingRequest, type TrainingPersistence, type TrainingStore } from '../training';
import type { AuthDatabase } from '../auth';
import type { DatabasePlayer } from '../database';
import type { TrainingSnapshot, TrainingState } from '../../features/study/training';
import type { WorkerEnv } from '../types';
import { answersAcrossLevels } from '../../bkt/ladder';

const env = {
  DATABASE_URL: 'postgresql://test:test@synthetic.invalid/test',
  JWT_SECRET: 'synthetic-secret-for-isolated-training-tests',
} as WorkerEnv;

const pupil: DatabasePlayer = {
  id: 'pupil-1', displayName: 'P001', avatar: 'tophat', role: 'PLAYER', isClaimed: false,
  username: null, pinHash: null, participantCode: 'P001', yearGroup: 5,
};
const visitor: DatabasePlayer = { ...pupil, id: 'visitor-1', displayName: 'Hana', participantCode: null, yearGroup: null };

function fixture() {
  const values = new Map<string, unknown>();
  const store: TrainingStore = {
    get: async <T>(key: string) => structuredClone(values.get(key)) as T | undefined,
    put: async (key, value) => { values.set(key, structuredClone(value)); },
  };
  const snapshots = new Map<string, TrainingSnapshot>();
  const persistence = {
    persistAttempt: jest.fn(async () => {}),
    persistSnapshot: jest.fn(async (playerId: string, snapshot: TrainingSnapshot) => { snapshots.set(playerId, snapshot); }),
    loadSnapshots: jest.fn(async (ids: string[]) => new Map(ids.filter((id) => snapshots.has(id)).map((id) => [id, snapshots.get(id)!]))),
  } satisfies TrainingPersistence;
  const database = {
    findPlayerById: jest.fn(async (id: string) => [pupil, visitor].find((player) => player.id === id) ?? null),
  } as unknown as AuthDatabase;
  let clock = 1_700_000_000_000;
  const call = async (path: string, body?: unknown, who: DatabasePlayer | null = pupil) => {
    const response = await handleTrainingRequest(new Request(`https://synthetic.invalid${path}`, {
      method: 'POST',
      headers: who ? { authorization: `Bearer ${jwt.sign({ playerId: who.id }, env.JWT_SECRET)}` } : {},
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }), env, store, { database, persistence, now: () => clock });
    return { status: response.status, data: await response.json() as Record<string, any> };
  };
  const state = () => values.get('training') as TrainingState;
  return { call, state, persistence, snapshots, wait: (ms: number) => { clock += ms; } };
}

describe('training round requests', () => {
  it('is for study participants only', async () => {
    const { call } = fixture();

    expect((await call('/api/study/training', undefined, null)).status).toBe(401);
    const refused = await call('/api/study/training', undefined, visitor);
    expect(refused.status).toBe(403);
    expect(refused.data).toEqual({ message: 'The training round is for study participants' });
  });

  it('shows the first question without its answer', async () => {
    const { call, state } = fixture();

    const { status, data } = await call('/api/study/training');

    expect(status).toBe(200);
    expect(data).toMatchObject({ total: 12, done: 0, complete: false });
    expect(data.question.options).toHaveLength(4);
    expect(data.question.context).toBe('WARMUP');
    expect(JSON.stringify(data)).not.toMatch(/"(correctIndex|answer|skillName|difficulty)":/);
    // The answer stays in the pupil's store on the server.
    expect(state().current!.correctIndex).toEqual(expect.any(Number));
  });

  it('keeps the same question when the page is reloaded', async () => {
    const { call, wait } = fixture();
    const first = (await call('/api/study/training')).data;
    wait(4_000);
    const again = (await call('/api/study/training')).data;

    expect(again.question.id).toBe(first.question.id);
    // The clock did not restart either.
    expect(again.question.expiresAt).toBe(first.question.expiresAt);
  });

  it('grades an answer, saves it, and only then moves on', async () => {
    const { call, state, persistence, wait } = fixture();
    const { question } = (await call('/api/study/training')).data;
    const correctIndex = state().current!.correctIndex;
    wait(6_000);

    const { status, data } = await call('/api/study/training/answer', { challengeId: question.id, selectedIndex: correctIndex });

    expect(status).toBe(200);
    expect(data).toMatchObject({ result: { isCorrect: true, timedOut: false }, done: 1, complete: false, question: null });
    expect(data.result.correctAnswer).toBe(question.options[correctIndex]);
    expect(persistence.persistAttempt).toHaveBeenCalledWith(expect.objectContaining({
      id: question.id,
      record: expect.objectContaining({ dbGameId: null, isCorrect: true, timeMs: 6_000 }),
    }));
    // The next question appears when the pupil asks for it.
    const next = (await call('/api/study/training')).data;
    expect(next.done).toBe(1);
    expect(next.question.id).not.toBe(question.id);
  });

  it('does not move on when the answer could not be saved', async () => {
    const { call, state, persistence } = fixture();
    const { question } = (await call('/api/study/training')).data;
    const correctIndex = state().current!.correctIndex;
    persistence.persistAttempt.mockRejectedValueOnce(new Error('Synthetic database outage'));
    jest.spyOn(console, 'error').mockImplementation(() => {});

    const failed = await call('/api/study/training/answer', { challengeId: question.id, selectedIndex: correctIndex });
    expect(failed.status).toBe(503);
    expect(state().done).toBe(0);
    expect(state().current!.id).toBe(question.id);

    // Sending it again works, and the answer is counted once.
    const retried = await call('/api/study/training/answer', { challengeId: question.id, selectedIndex: correctIndex });
    expect(retried.status).toBe(200);
    expect(retried.data.done).toBe(1);
    jest.restoreAllMocks();
  });

  it('refuses an answer to a question that is already closed', async () => {
    const { call, state, persistence } = fixture();
    const { question } = (await call('/api/study/training')).data;
    const answer = { challengeId: question.id, selectedIndex: state().current!.correctIndex };
    await call('/api/study/training/answer', answer);

    const repeated = await call('/api/study/training/answer', answer);

    expect(repeated.status).toBe(409);
    expect(repeated.data).toMatchObject({ message: 'That question is closed', done: 1 });
    expect(persistence.persistAttempt).toHaveBeenCalledTimes(1);
  });

  it('closes a question left on screen as out of time when the pupil comes back', async () => {
    const { call, persistence, wait } = fixture();
    const { question } = (await call('/api/study/training')).data;
    wait(5 * 60_000);

    const back = (await call('/api/study/training')).data;

    expect(back.done).toBe(1);
    expect(back.question.id).not.toBe(question.id);
    expect(persistence.persistAttempt).toHaveBeenCalledWith(expect.objectContaining({
      id: question.id, record: expect.objectContaining({ selectedIndex: null, isCorrect: false }),
    }));
  });

  it('rejects a malformed answer without touching the round', async () => {
    const { call, state } = fixture();
    await call('/api/study/training');

    expect((await call('/api/study/training/answer', { challengeId: 'x', selectedIndex: 7 })).status).toBe(400);
    expect((await call('/api/study/training/answer', { selectedIndex: 0 })).status).toBe(400);
    expect(state().done).toBe(0);
  });

  it('saves the snapshot after the twelfth answer, once', async () => {
    const { call, state, persistence, snapshots } = fixture();
    let last: Record<string, any> = {};
    for (let n = 0; n < 12; n++) {
      const { question } = (await call('/api/study/training')).data;
      last = (await call('/api/study/training/answer', {
        challengeId: question.id, selectedIndex: state().current!.correctIndex,
      })).data;
      expect(persistence.persistSnapshot).toHaveBeenCalledTimes(n === 11 ? 1 : 0);
    }

    expect(last).toMatchObject({ done: 12, complete: true });
    // Every answer right: placement asks at levels 3, 4 and 5 and settles on 5,
    // so one answer sits on level 5 and two on the levels below.
    const saved = snapshots.get('pupil-1')!;
    expect(saved.attempts).toEqual({ Addition: 1, Subtraction: 1, Multiplication: 1, Division: 1 });
    for (const skill of ['Addition', 'Subtraction', 'Multiplication', 'Division']) {
      expect(saved.ladder?.[skill].level).toBe(5);
      expect(answersAcrossLevels(saved.ladder?.[skill], saved.attempts[skill])).toBe(3);
    }
    expect(persistence.persistAttempt).toHaveBeenCalledTimes(12);
    // Coming back shows the finished round, with no new question.
    expect((await call('/api/study/training')).data).toEqual({ total: 12, done: 12, complete: true, question: null });
  });

  it('does not let a pupil with a snapshot start the round again', async () => {
    const first = fixture();
    first.snapshots.set('pupil-1', { mastery: {}, attempts: {}, responseTimesMs: [] });

    const { data } = await first.call('/api/study/training');

    expect(data).toEqual({ total: 12, done: 12, complete: true, question: null });
    expect(first.state()).toBeUndefined();
  });
});

describe('routing a training request to the pupil’s store', () => {
  const request = (token?: string) => new Request('https://synthetic.invalid/api/study/training', {
    method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {},
  });

  it('reads the player from the token', () => {
    expect(claimedPlayerId(request(jwt.sign({ playerId: 'pupil-1' }, env.JWT_SECRET)))).toBe('pupil-1');
  });

  it('gives nothing for a missing or broken token', () => {
    expect(claimedPlayerId(request())).toBeNull();
    expect(claimedPlayerId(request('not-a-token'))).toBeNull();
    expect(claimedPlayerId(request(jwt.sign({ playerId: 'a b/c' }, env.JWT_SECRET)))).toBeNull();
  });

  it('cannot be used to open someone else’s round: the store checks the token itself', async () => {
    const { call, state } = fixture();
    await call('/api/study/training');
    // Another participant's valid token, sent to this pupil's store.
    const other: DatabasePlayer = { ...pupil, id: 'visitor-1', participantCode: 'P002' };
    const stranger = await handleTrainingRequest(new Request('https://synthetic.invalid/api/study/training', {
      method: 'POST', headers: { authorization: `Bearer ${jwt.sign({ playerId: other.id }, env.JWT_SECRET)}` },
    }), env, { get: async <T>() => state() as T, put: async () => {} }, {
      database: { findPlayerById: async () => other } as unknown as AuthDatabase,
      persistence: { persistAttempt: jest.fn(), persistSnapshot: jest.fn(), loadSnapshots: jest.fn(async () => new Map()) },
    });
    expect(stranger.status).toBe(404);
  });
});
