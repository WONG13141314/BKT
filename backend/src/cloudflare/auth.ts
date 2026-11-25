import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { AuthResult, PublicPlayer } from '../features/auth/auth.types';
import type { ClaimInput, GuestInput, SignInInput } from '../features/auth/auth.validation';
import {
  nextStudyStep, type CreateParticipantsInput, type FeedbackInput, type ParticipantSignInInput, type StudyStep,
} from '../features/study/study';
import { CloudflareDatabase, type DatabasePlayer, type ParticipantCard, type StudyOverview } from './database';
import { studyExportZip } from '../features/study/export';
import type { WorkerEnv } from './types';

export type AuthDatabase = Pick<CloudflareDatabase,
  'findPlayerById' | 'findPlayerByUsername' | 'createGuest' | 'touchPlayer' |
  'claimPlayer' | 'updateProfile' | 'createParticipants' | 'findParticipantByCode' | 'saveFeedback' |
  'studyOverview' | 'createGroups' | 'moveParticipant' | 'studyFacts' | 'saveStudyRoom' | 'studyExportRows'>;

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

export function toPublicPlayer(player: DatabasePlayer): PublicPlayer {
  return {
    id: player.id, displayName: player.displayName, avatar: player.avatar,
    role: player.role, isClaimed: player.isClaimed, username: player.username,
    participantCode: player.participantCode ?? null, yearGroup: player.yearGroup ?? null,
  };
}

/** Compares every character, so the time taken does not reveal how many matched. */
function sameKey(expected: string, given: string): boolean {
  let difference = expected.length ^ given.length;
  for (let i = 0; i < expected.length; i++) {
    difference |= expected.charCodeAt(i) ^ (given.charCodeAt(i) || 0);
  }
  return difference === 0;
}

/**
 * A study profile holds a code and nothing personal. A username, or a new
 * display name, would put something a pupil typed into the database.
 */
function refuseForParticipant(player: DatabasePlayer | null): void {
  if (player?.participantCode) throw new ApiError('A study profile cannot be changed', 403);
}

function existingPlayer(player: DatabasePlayer | null): DatabasePlayer {
  if (!player) throw new ApiError('Profile no longer exists', 401);
  return player;
}

function issueToken(playerId: string, env: WorkerEnv): string {
  return jwt.sign({ playerId }, env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: (env.JWT_EXPIRES_IN ?? '90d') as jwt.SignOptions['expiresIn'],
  });
}

export function readBearerToken(authorization: string | null): string | null {
  return authorization?.startsWith('Bearer ') ? authorization.slice(7) : null;
}

/** Browsers cannot set headers on a WebSocket, so the token rides as a subprotocol. */
export const SOCKET_PROTOCOL = 'mathopoly';

/**
 * Reads the learner token for `/ws`. Current clients offer `mathopoly, <token>`
 * as WebSocket subprotocols, which keeps the token out of URLs and request
 * logs. The `?token=` query remains accepted for pages loaded before this.
 */
export function readSocketToken(request: Request): { token: string | null; viaProtocol: boolean } {
  const offered = (request.headers.get('sec-websocket-protocol') ?? '').split(',').map((value) => value.trim());
  if (offered[0] === SOCKET_PROTOCOL && offered[1]) return { token: offered[1], viaProtocol: true };
  return { token: new URL(request.url).searchParams.get('token'), viaProtocol: false };
}

/** A browser closes the socket unless the server selects one offered subprotocol. */
export function socketProtocolHeaders(viaProtocol: boolean): HeadersInit | undefined {
  return viaProtocol ? { 'sec-websocket-protocol': SOCKET_PROTOCOL } : undefined;
}

/** Profiles a room already looked up, so a reconnect need not wait for the database. */
export interface ProfileCache {
  get(playerId: string): Promise<PublicPlayer | undefined>;
  set(player: PublicPlayer): Promise<void>;
}

/** Verifies the same HS256 playerId tokens already issued by the Render backend. */
export async function authenticateToken(
  token: string | null | undefined, env: WorkerEnv,
  database: AuthDatabase = new CloudflareDatabase(env.DATABASE_URL),
  cache?: ProfileCache,
): Promise<PublicPlayer> {
  if (!token) throw new ApiError('Authentication required', 401);
  let playerId: string;
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof payload === 'string' || typeof payload.playerId !== 'string' || !payload.playerId) {
      throw new Error('Missing player identity');
    }
    playerId = payload.playerId;
  } catch {
    throw new ApiError('Authentication required', 401);
  }
  // The signature is always checked; only the profile lookup is reused.
  const cached = await cache?.get(playerId);
  if (cached) return cached;
  const player = toPublicPlayer(existingPlayer(await database.findPlayerById(playerId)));
  await cache?.set(player);
  return player;
}

/** Executed inside ApiDO so the unchanged bcrypt cost 10 has the DO CPU allowance. */
export function createAuthService(
  env: WorkerEnv, database: AuthDatabase = new CloudflareDatabase(env.DATABASE_URL),
) {
  return {
    async createGuest(data: GuestInput): Promise<AuthResult> {
      const player = await database.createGuest(data.displayName, data.avatar);
      return { player: toPublicPlayer(player), token: issueToken(player.id, env) };
    },
    async refresh(playerId: string): Promise<AuthResult> {
      const player = existingPlayer(await database.touchPlayer(playerId));
      return { player: toPublicPlayer(player), token: issueToken(player.id, env) };
    },
    async claim(playerId: string, data: ClaimInput): Promise<PublicPlayer> {
      refuseForParticipant(await database.findPlayerById(playerId));
      const existing = await database.findPlayerByUsername(data.username);
      if (existing && existing.id !== playerId) {
        throw new ApiError('That username is already taken', 409);
      }
      const pinHash = await bcrypt.hash(data.pin, 10);
      try {
        return toPublicPlayer(existingPlayer(
          await database.claimPlayer(playerId, data.username, pinHash),
        ));
      } catch (error) {
        // A second claimant can win the unique constraint while bcrypt is running.
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
          throw new ApiError('That username is already taken', 409);
        }
        throw error;
      }
    },
    async signIn(data: SignInInput): Promise<AuthResult> {
      const player = await database.findPlayerByUsername(data.username);
      if (!player?.pinHash || !(await bcrypt.compare(data.pin, player.pinHash))) {
        throw new ApiError('Wrong username or PIN', 401);
      }
      const updated = existingPlayer(await database.touchPlayer(player.id));
      return { player: toPublicPlayer(updated), token: issueToken(updated.id, env) };
    },
    async updateProfile(
      playerId: string, data: { displayName?: string; avatar?: string },
    ): Promise<PublicPlayer> {
      // A participant may pick another token, but not store a name.
      if (data.displayName !== undefined) refuseForParticipant(await database.findPlayerById(playerId));
      return toPublicPlayer(existingPlayer(await database.updateProfile(playerId, data)));
    },
    /** A pupil enters the study with the code and the four letters on their card. */
    async participantSignIn(data: ParticipantSignInInput): Promise<AuthResult> {
      const participant = await database.findParticipantByCode(data.code);
      if (!participant?.accessKey || !sameKey(participant.accessKey, data.key)) {
        throw new ApiError('Check the code and letters on your card', 401);
      }
      const updated = existingPlayer(await database.touchPlayer(participant.id));
      return { player: toPublicPlayer(updated), token: issueToken(updated.id, env) };
    },
    /** A pupil's answers on the feedback screen after a study game. */
    async saveFeedback(requester: PublicPlayer, data: FeedbackInput): Promise<void> {
      if (!requester.participantCode) throw new ApiError('Feedback is for study participants', 403);
      if (!(await database.saveFeedback(requester.id, data))) throw new ApiError('Game not found', 404);
    },
    /** Researchers only: make the next participants and return their cards. */
    async createParticipants(requester: PublicPlayer, data: CreateParticipantsInput): Promise<ParticipantCard[]> {
      if (requester.role !== 'ADMIN') throw new ApiError('Researchers only', 403);
      return database.createParticipants(data.count, data.yearGroup);
    },
    async studyOverview(requester: PublicPlayer): Promise<StudyOverview> {
      if (requester.role !== 'ADMIN') throw new ApiError('Researchers only', 403);
      return database.studyOverview();
    },
    /** Researchers only: all study data as one ZIP of CSV files with a README. */
    async studyExport(requester: PublicPlayer, now: Date = new Date()): Promise<Uint8Array> {
      if (requester.role !== 'ADMIN') throw new ApiError('Researchers only', 403);
      return studyExportZip(await database.studyExportRows(), now);
    },
    /** Researchers only: put the pupils who have no group into groups. */
    async createGroups(requester: PublicPlayer, session: number): Promise<string[]> {
      if (requester.role !== 'ADMIN') throw new ApiError('Researchers only', 403);
      const codes = await database.createGroups(session);
      if (!codes) throw new ApiError('Groups need 3 or 4 pupils each. That cannot be done with 1, 2 or 5 pupils.', 409);
      return codes;
    },
    /** Researchers only: move one pupil; the move is logged. */
    async moveParticipant(
      requester: PublicPlayer, data: { participantCode: string; groupCode: string | null; note?: string },
    ): Promise<void> {
      if (requester.role !== 'ADMIN') throw new ApiError('Researchers only', 403);
      if (!(await database.moveParticipant(data.participantCode, data.groupCode, data.note))) {
        throw new ApiError('Pupil or group not found', 404);
      }
    },
    /** What this pupil does next in the study. */
    async studyStep(requester: PublicPlayer): Promise<StudyStep> {
      const facts = requester.participantCode ? await database.studyFacts(requester.id) : null;
      if (!facts) throw new ApiError('This page is for study participants', 403);
      return nextStudyStep(facts);
    },
    /** The pupil who opens a group's classmates game tells the others which room it is. */
    async announceStudyRoom(requester: PublicPlayer, roomCode: string): Promise<void> {
      const facts = requester.participantCode ? await database.studyFacts(requester.id) : null;
      const next = facts ? nextStudyStep(facts) : null;
      if (next?.step !== 'GAME' || next.study.mode !== 'MULTI' || !next.isHost) {
        throw new ApiError('Not your room to open', 403);
      }
      await database.saveStudyRoom(next.study.groupCode, next.study.orderPosition, roomCode);
    },
  };
}
