import { z } from 'zod';
import {
  AVATARS, claimSchema, displayNameSchema, guestSchema, signInSchema,
} from '../features/auth/auth.validation';
import {
  ApiError, authenticateToken, createAuthService, readBearerToken, type AuthDatabase,
} from './auth';
import { CloudflareDatabase } from './database';
import {
  createGroupsSchema, createParticipantsSchema, feedbackSchema, moveParticipantSchema,
  participantSignInSchema, studyRoomSchema,
} from '../features/study/study';
import type { WorkerEnv } from './types';

const updateProfileSchema = z.object({
  displayName: displayNameSchema.optional(), avatar: z.enum(AVATARS).optional(),
});

export function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status, headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new ApiError('Invalid JSON body', 400);
  }
}

/** Auth and study-setup API; game HTTP requests are routed to the owning RoomDO by the Worker. */
export async function handleApiRequest(
  request: Request, env: WorkerEnv, injectedDatabase?: AuthDatabase,
): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/\/$/, '');
  const method = request.method;
  if (path === '/api/health' && method === 'GET') {
    return jsonResponse({ status: 'ok', environment: 'production' });
  }

  try {
    const database = injectedDatabase ?? new CloudflareDatabase(env.DATABASE_URL);
    const auth = createAuthService(env, database);
    if (path === '/api/auth/guest' && method === 'POST') {
      return jsonResponse(await auth.createGuest(guestSchema.parse(await readJson(request))), 201);
    }
    if (path === '/api/auth/signin' && method === 'POST') {
      return jsonResponse(await auth.signIn(signInSchema.parse(await readJson(request))));
    }
    if (path === '/api/auth/participant' && method === 'POST') {
      return jsonResponse(await auth.participantSignIn(participantSignInSchema.parse(await readJson(request))));
    }
    const knownProtectedRoute =
      (path === '/api/study/participants' && method === 'POST') ||
      (path === '/api/study/feedback' && method === 'POST') ||
      (path === '/api/study/overview' && method === 'GET') ||
      (path === '/api/study/export' && method === 'GET') ||
      (path === '/api/study/groups' && method === 'POST') ||
      (path === '/api/study/groups/move' && method === 'POST') ||
      (path === '/api/study/me' && method === 'GET') ||
      (path === '/api/study/room' && method === 'POST') ||
      (path === '/api/auth/refresh' && method === 'POST') ||
      (path === '/api/auth/claim' && method === 'POST') ||
      (path === '/api/auth/me' && (method === 'GET' || method === 'PATCH'));
    if (!knownProtectedRoute) return jsonResponse({ message: 'Not found' }, 404);
    const player = await authenticateToken(readBearerToken(request.headers.get('authorization')), env, database);
    if (path === '/api/study/participants') {
      const participants = await auth.createParticipants(player, createParticipantsSchema.parse(await readJson(request)));
      return jsonResponse({ participants }, 201);
    }
    if (path === '/api/study/overview') return jsonResponse(await auth.studyOverview(player));
    if (path === '/api/study/export') {
      const now = new Date();
      const zip = await auth.studyExport(player, now);
      const stamp = now.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
      return new Response(zip.slice().buffer as ArrayBuffer, {
        headers: {
          'content-type': 'application/zip',
          'content-disposition': `attachment; filename="mathopoly-study-data-${stamp}.zip"`,
          'cache-control': 'no-store',
        },
      });
    }
    if (path === '/api/study/groups') {
      const { session } = createGroupsSchema.parse(await readJson(request));
      return jsonResponse({ groups: await auth.createGroups(player, session) }, 201);
    }
    if (path === '/api/study/groups/move') {
      await auth.moveParticipant(player, moveParticipantSchema.parse(await readJson(request)));
      return jsonResponse({ moved: true });
    }
    if (path === '/api/study/me') return jsonResponse(await auth.studyStep(player));
    if (path === '/api/study/room') {
      await auth.announceStudyRoom(player, studyRoomSchema.parse(await readJson(request)).roomCode);
      return jsonResponse({ saved: true }, 201);
    }
    if (path === '/api/study/feedback') {
      await auth.saveFeedback(player, feedbackSchema.parse(await readJson(request)));
      return jsonResponse({ saved: true }, 201);
    }
    if (path === '/api/auth/refresh') return jsonResponse(await auth.refresh(player.id));
    if (path === '/api/auth/claim') {
      return jsonResponse({ player: await auth.claim(player.id, claimSchema.parse(await readJson(request))) });
    }
    if (method === 'GET') return jsonResponse({ player });
    return jsonResponse({
      player: await auth.updateProfile(player.id, updateProfileSchema.parse(await readJson(request))),
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return jsonResponse({ message: error.issues[0]?.message ?? 'Validation error', errors: error.issues }, 400);
    }
    if (error instanceof ApiError) return jsonResponse({ message: error.message }, error.status);
    // Database errors can contain connection details. Keep them out of browser responses.
    console.error('[api] Request failed:', error instanceof Error ? error.name : 'Unknown error');
    return jsonResponse({ message: 'Internal server error' }, 500);
  }
}
