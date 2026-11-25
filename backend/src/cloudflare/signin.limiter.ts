import { signInSchema } from '../features/auth/auth.validation';
import { participantSignInSchema } from '../features/study/study';
import { jsonResponse } from './http';

// A sign-in is a username and a 6-digit PIN. With no limit on tries, a script
// could walk through every PIN for a known username. Each username therefore
// gets its own small counter: a few free tries, then one try a minute.
// A study sign-in (participant code and the four letters on the card) is
// limited the same way, one counter per code.

/** Set by the gateway only, on a well-formed sign-in it routed by username. */
export const SIGNIN_LIMIT_HEADER = 'x-mathopoly-signin-limit';
/** Tries a learner gets before having to wait. */
export const SIGNIN_FREE_ATTEMPTS = 5;
/** The wait after the free tries are used, and after each try from then on. */
export const SIGNIN_LOCK_MS = 60_000;
/** A counter left alone this long is forgotten. */
export const SIGNIN_FORGET_MS = 15 * 60_000;

interface SignInAttempts {
  attempts: number;
  lockedUntil: number;
}

/** The part of Durable Object storage the limiter uses. */
export interface SignInStore {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
  setAlarm(scheduledTime: number): Promise<void>;
  deleteAlarm(): Promise<void>;
}

/**
 * The account a sign-in request is for, or null when the request is not a
 * complete sign-in. Reads a copy of the body, leaving the request usable.
 */
export async function signInLimitKey(request: Request): Promise<string | null> {
  const path = new URL(request.url).pathname.replace(/\/$/, '');
  if (request.method !== 'POST') return null;
  try {
    if (path === '/api/auth/signin') {
      const parsed = signInSchema.safeParse(await request.clone().json());
      return parsed.success ? parsed.data.username : null;
    }
    if (path === '/api/auth/participant') {
      const parsed = participantSignInSchema.safeParse(await request.clone().json());
      // Usernames are lower case and codes upper case, so the two never collide.
      return parsed.success ? parsed.data.code : null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Run one sign-in for the username this store belongs to.
 *
 * The try is counted before the PIN is checked: counting failures afterwards
 * would let many requests sent at once all be checked before any was counted.
 * A correct PIN clears the counter.
 */
export async function limitSignIn(
  storage: SignInStore, run: () => Promise<Response>, now: number = Date.now(),
): Promise<Response> {
  const blocked = await countAttempt(storage, now);
  if (blocked) return blocked;

  const response = await run();
  if (response.ok) {
    await storage.delete('signin');
    await storage.deleteAlarm();
  }
  return response;
}

const counting = new WeakMap<SignInStore, Promise<unknown>>();

/** Count one try, one request at a time. Returns the refusal while a wait is on. */
function countAttempt(storage: SignInStore, now: number): Promise<Response | null> {
  const turn = (counting.get(storage) ?? Promise.resolve()).then(async () => {
    const saved = await storage.get<SignInAttempts>('signin') ?? { attempts: 0, lockedUntil: 0 };
    if (now < saved.lockedUntil) {
      const seconds = Math.ceil((saved.lockedUntil - now) / 1_000);
      const response = jsonResponse({ message: 'Too many wrong tries. Wait one minute, then try again.' }, 429);
      response.headers.set('retry-after', String(seconds));
      return response;
    }
    const attempts = saved.attempts + 1;
    await storage.put('signin', {
      attempts,
      lockedUntil: attempts >= SIGNIN_FREE_ATTEMPTS ? now + SIGNIN_LOCK_MS : 0,
    } satisfies SignInAttempts);
    await storage.setAlarm(now + SIGNIN_FORGET_MS);
    return null;
  });
  counting.set(storage, turn.catch(() => undefined));
  return turn;
}
