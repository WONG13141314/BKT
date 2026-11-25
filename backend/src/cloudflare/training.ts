import { z } from 'zod';
import {
  answerTraining, isQuestionOver, isTrainingComplete, showNextQuestion, startTraining,
  toPublicTraining, trainingSnapshot, TRAINING_PER_SKILL, type TrainingState,
} from '../features/study/training';
import { ACTIVE_SKILL_NAMES } from '../features/game/game.constants';
import type { PublicPlayer } from '../features/auth/auth.types';
import { ApiError, authenticateToken, readBearerToken, type AuthDatabase } from './auth';
import { CloudflarePersistence } from './database';
import { jsonResponse } from './http';
import type { WorkerEnv } from './types';

// The training round over plain requests: ask for the question on screen, send
// an answer, ask for the next. One small store per pupil holds the question and
// its answer, so the answer never reaches the browser before it is graded.

/** The part of Durable Object storage the training round uses. */
export interface TrainingStore {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
}

export type TrainingPersistence = Pick<CloudflarePersistence, 'persistAttempt' | 'persistSnapshot' | 'loadSnapshots'>;

export interface TrainingDependencies {
  database?: AuthDatabase;
  persistence?: TrainingPersistence;
  now?: () => number;
}

const answerSchema = z.object({
  challengeId: z.string().min(1).max(100),
  /** Null when the time ran out with no option chosen. */
  selectedIndex: z.number().int().min(0).max(3).nullable(),
});

/** What a pupil who already has a snapshot sees: the round, finished. */
const TOTAL = ACTIVE_SKILL_NAMES.length * TRAINING_PER_SKILL;
const DONE = { total: TOTAL, done: TOTAL, complete: true, question: null };

/**
 * Write an answer and, after the last one, the snapshot. Both are safe to
 * repeat, so a request that failed half-way is simply sent again.
 */
async function save(
  persistence: TrainingPersistence, state: TrainingState,
  attempt: Parameters<TrainingPersistence['persistAttempt']>[0],
): Promise<void> {
  await persistence.persistAttempt(attempt);
  if (isTrainingComplete(state)) await persistence.persistSnapshot(state.playerId, trainingSnapshot(state));
}

export async function handleTrainingRequest(
  request: Request, env: WorkerEnv, store: TrainingStore, dependencies: TrainingDependencies = {},
): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/\/$/, '');
  const now = dependencies.now ?? Date.now;
  try {
    // Always read what was sent, even for a request that is about to be
    // refused: a reply sent over an unread body can break the connection for
    // the browser's next request.
    const sent = request.method === 'POST' ? await request.text() : '';
    const player: PublicPlayer = await authenticateToken(
      readBearerToken(request.headers.get('authorization')), env, dependencies.database,
    );
    if (!player.participantCode) throw new ApiError('The training round is for study participants', 403);
    const persistence = dependencies.persistence ?? new CloudflarePersistence(env.DATABASE_URL);
    let state = await store.get<TrainingState>('training');
    // One store per pupil: a token for someone else must not read or move it.
    if (state && state.playerId !== player.id) throw new ApiError('Not found', 404);

    // A question left on screen past its time is closed as "out of time"
    // before anything else, however the pupil comes back.
    if (state && isQuestionOver(state, now())) {
      const expired = answerTraining(state, state.current!.id, null, now())!;
      await save(persistence, expired.state, {
        id: state.current!.id, record: expired.attempt, answeredAt: new Date(now()).toISOString(),
      });
      state = expired.state;
      await store.put('training', state);
    }

    // The question on screen, starting the round or the next question as needed.
    if (path === '/api/study/training' && request.method === 'POST') {
      if (!state) {
        // A pupil does the training round once; a finished one is not repeated.
        if ((await persistence.loadSnapshots([player.id])).has(player.id)) return jsonResponse(DONE);
        state = startTraining(player.id, now());
      }
      const shown = showNextQuestion(state, now());
      if (shown !== state) await store.put('training', shown);
      return jsonResponse(toPublicTraining(shown));
    }

    if (path === '/api/study/training/answer' && request.method === 'POST') {
      let body: unknown;
      try { body = JSON.parse(sent); } catch { throw new ApiError('Invalid JSON body', 400); }
      const { challengeId, selectedIndex } = answerSchema.parse(body);
      const graded = state ? answerTraining(state, challengeId, selectedIndex, now()) : null;
      // Not the question on screen: it was answered already, or its time ran out.
      if (!state || !graded) {
        return jsonResponse({ message: 'That question is closed', ...(state ? toPublicTraining(state) : {}) }, 409);
      }
      await save(persistence, graded.state, {
        id: challengeId, record: graded.attempt, answeredAt: new Date(now()).toISOString(),
      });
      await store.put('training', graded.state);
      return jsonResponse({ result: graded.result, ...toPublicTraining(graded.state) });
    }

    return jsonResponse({ message: 'Not found' }, 404);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return jsonResponse({ message: error.issues[0]?.message ?? 'Validation error' }, 400);
    }
    if (error instanceof ApiError) return jsonResponse({ message: error.message }, error.status);
    // The answer was not saved, so the round has not moved on: the pupil can send it again.
    console.error('[training] Request failed:', error instanceof Error ? error.name : 'Unknown error');
    return jsonResponse({ message: 'Could not save your answer. Please try again.' }, 503);
  }
}

/**
 * The player a request claims to be, read from the token WITHOUT checking it.
 * Used only to pick which pupil's store a request goes to; the store checks the
 * token properly before it does anything.
 */
export function claimedPlayerId(request: Request): string | null {
  const token = readBearerToken(request.headers.get('authorization'));
  const payload = token?.split('.')[1];
  if (!payload) return null;
  try {
    const { playerId } = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { playerId?: unknown };
    return typeof playerId === 'string' && /^[\w-]{1,100}$/.test(playerId) ? playerId : null;
  } catch {
    return null;
  }
}
