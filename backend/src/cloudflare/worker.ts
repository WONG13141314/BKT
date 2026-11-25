import { handleApiRequest, jsonResponse } from './http';
import { allowedOrigin } from './origins';
import { readSocketToken } from './auth';
import { limitSignIn, signInLimitKey, SIGNIN_LIMIT_HEADER } from './signin.limiter';
import { claimedPlayerId, handleTrainingRequest } from './training';
import type { WorkerEnv } from './types';
export { GameRoom as MathopolyGameRoom } from './room';
export { PlayerDirectory as MathopolyPlayerDirectory } from './player-directory';

const TRAINING_PATH = '/api/study/training';

/** Gives auth operations the Durable Object CPU budget, including bcrypt cost 10. */
export class MathopolyApi {
  /** One pupil's training requests, one at a time, in the order they arrived. */
  private training: Promise<unknown> = Promise.resolve();

  constructor(private readonly ctx: DurableObjectState, private readonly env: WorkerEnv) {}

  fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname.startsWith(TRAINING_PATH)) {
      const response = this.training.then(() => handleTrainingRequest(request, this.env, this.ctx.storage));
      this.training = response.catch(() => undefined);
      return response;
    }
    // Only a sign-in the gateway routed by username lands on that username's
    // instance, which counts its tries. Every other request gets a fresh one.
    if (request.headers.get(SIGNIN_LIMIT_HEADER)) {
      return limitSignIn(this.ctx.storage, () => handleApiRequest(request, this.env));
    }
    return handleApiRequest(request, this.env);
  }

  /** The sign-in counter was left alone long enough to forget. */
  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const normalized = url.pathname.replace(/\/+$/, '') || '/';
    const dynamic = normalized === '/ws' || normalized === '/api' || normalized.startsWith('/api/');
    if (!dynamic) return env.ASSETS.fetch(request);
    if (normalized !== url.pathname) {
      url.pathname = normalized;
      request = new Request(url, request);
    }
    if (!allowedOrigin(request, env)) return jsonResponse({ message: 'Origin not allowed' }, 403);
    const cors: Record<string, string> = {
      'access-control-allow-origin': request.headers.get('origin') ?? url.origin,
      'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
      'access-control-allow-headers': 'Authorization,Content-Type', vary: 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      let response: Response;
      if (url.pathname === '/ws') {
        const room = url.searchParams.get('room');
        if (room && !/^[\w-]{1,100}$/.test(room)) return jsonResponse({ message: 'Invalid room code' }, 400);
        const { token } = readSocketToken(request);
        if (!token || token.length > 4096) return jsonResponse({ message: 'Authentication required' }, 401);
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
        const session = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
        const id = env.ROOMS.idFromName(room ? `room:${room}` : `session:${session}`);
        return env.ROOMS.get(id).fetch(request);
      }
      const gameRoute = url.pathname.match(/^\/api\/games(?:\/([^/]+)(?:\/scores)?)?$/);
      if (gameRoute) {
        const code = gameRoute[1] ? decodeURIComponent(gameRoute[1]).replace(/^game_/, '') : crypto.randomUUID();
        if (!/^[\w-]{1,100}$/.test(code)) return jsonResponse({ message: 'Invalid game id' }, 400);
        url.searchParams.set('room', code);
        response = await env.ROOMS.get(env.ROOMS.idFromName(`room:${code}`)).fetch(new Request(url, request));
      } else {
        // A browser cannot choose this header: it is removed, then set here alone.
        const signInFor = await signInLimitKey(request);
        const headers = new Headers(request.headers);
        headers.delete(SIGNIN_LIMIT_HEADER);
        if (signInFor) headers.set(SIGNIN_LIMIT_HEADER, '1');
        // A pupil's training round lives in one instance, so its questions keep their order.
        const trainee = url.pathname.startsWith(TRAINING_PATH) ? claimedPlayerId(request) : null;
        const id = env.API.idFromName(signInFor ? `signin:${signInFor}`
          : trainee ? `training:${trainee}` : `request:${crypto.randomUUID()}`);
        response = await env.API.get(id).fetch(new Request(request, { headers }));
      }
      const headers = new Headers(response.headers);
      for (const [name, value] of Object.entries(cors)) headers.set(name, value);
      return new Response(response.body, { status: response.status, headers });
    } catch (error) {
      console.error('[worker] Request failed:', error instanceof Error ? error.name : 'Unknown error');
      return jsonResponse({ message: 'Service temporarily unavailable' }, 503);
    }
  },
};
