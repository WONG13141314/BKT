import {
  limitSignIn,
  signInLimitKey,
  SIGNIN_FORGET_MS,
  SIGNIN_FREE_ATTEMPTS,
  SIGNIN_LOCK_MS,
  type SignInStore,
} from '../signin.limiter';

const NOW = 1_700_000_000_000;

function storeFixture(): SignInStore & { values: Map<string, unknown>; alarm: number | null } {
  const values = new Map<string, unknown>();
  const store = {
    values,
    alarm: null as number | null,
    get: async <T>(key: string) => values.get(key) as T | undefined,
    put: async (key: string, value: unknown) => { values.set(key, value); },
    delete: async (key: string) => values.delete(key),
    setAlarm: async (at: number) => { store.alarm = at; },
    deleteAlarm: async () => { store.alarm = null; },
  };
  return store;
}

const wrongPin = async () => new Response('{}', { status: 401 });
const rightPin = async () => new Response('{}', { status: 200 });
const signIn = (body: unknown, path = '/api/auth/signin', method = 'POST') =>
  new Request(`https://game.example${path}`, {
    method, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });

describe('study sign-in is limited too', () => {
  it('counts tries for each participant code', async () => {
    expect(await signInLimitKey(signIn({ code: 'p012', key: 'k7qd' }, '/api/auth/participant'))).toBe('P012');
    // Half a card is not a sign-in, so it is not routed to a counter.
    expect(await signInLimitKey(signIn({ code: 'P012' }, '/api/auth/participant'))).toBeNull();
    expect(await signInLimitKey(signIn({ code: 'P012', key: 'K7QD' }, '/api/auth/participant', 'GET'))).toBeNull();
  });
});

describe('sign-in attempt limit', () => {
  it('lets a learner mistype a few times, then makes them wait a minute', async () => {
    const store = storeFixture();
    const check = jest.fn(wrongPin);

    for (let attempt = 0; attempt < SIGNIN_FREE_ATTEMPTS; attempt++) {
      expect((await limitSignIn(store, check, NOW + attempt)).status).toBe(401);
    }
    const blocked = await limitSignIn(store, check, NOW + 10);

    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await blocked.json()).toEqual({ message: expect.stringMatching(/wait one minute/i) });
    // The PIN is not even looked at while the wait lasts.
    expect(check).toHaveBeenCalledTimes(SIGNIN_FREE_ATTEMPTS);
  });

  it('allows one more try after each wait, so guessing every PIN is not practical', async () => {
    const store = storeFixture();
    for (let attempt = 0; attempt < SIGNIN_FREE_ATTEMPTS; attempt++) await limitSignIn(store, wrongPin, NOW);

    const afterWait = NOW + SIGNIN_LOCK_MS;
    expect((await limitSignIn(store, wrongPin, afterWait)).status).toBe(401);
    expect((await limitSignIn(store, wrongPin, afterWait + 1)).status).toBe(429);
  });

  it('clears the count when the right PIN is entered', async () => {
    const store = storeFixture();
    for (let attempt = 0; attempt < SIGNIN_FREE_ATTEMPTS - 1; attempt++) await limitSignIn(store, wrongPin, NOW);

    expect((await limitSignIn(store, rightPin, NOW)).status).toBe(200);

    expect(store.values.size).toBe(0);
    expect(store.alarm).toBeNull();
    expect((await limitSignIn(store, wrongPin, NOW)).status).toBe(401);
  });

  it('counts a try before checking it, so tries sent together cannot all get through', async () => {
    const store = storeFixture();
    const check = jest.fn(wrongPin);

    const responses = await Promise.all(
      Array.from({ length: 20 }, () => limitSignIn(store, check, NOW)));

    expect(check).toHaveBeenCalledTimes(SIGNIN_FREE_ATTEMPTS);
    expect(responses.filter((response) => response.status === 429)).toHaveLength(20 - SIGNIN_FREE_ATTEMPTS);
  });

  it('schedules the count to be forgotten', async () => {
    const store = storeFixture();
    await limitSignIn(store, wrongPin, NOW);
    expect(store.alarm).toBe(NOW + SIGNIN_FORGET_MS);
  });
});

describe('which requests are limited', () => {
  it('keys a complete sign-in by its username, whatever its capitals or spaces', async () => {
    expect(await signInLimitKey(signIn({ username: '  Test_Host ', pin: '123456' }))).toBe('test_host');
    expect(await signInLimitKey(signIn({ username: 'test_host', pin: '000000' }, '/api/auth/signin/'))).toBe('test_host');
  });

  it('leaves the request body readable for the sign-in itself', async () => {
    const request = signIn({ username: 'test_host', pin: '123456' });
    await signInLimitKey(request);
    expect(await request.json()).toEqual({ username: 'test_host', pin: '123456' });
  });

  it('does not limit other routes or incomplete sign-ins', async () => {
    expect(await signInLimitKey(signIn({ username: 'test_host', pin: '123456' }, '/api/auth/claim'))).toBeNull();
    expect(await signInLimitKey(signIn({ username: 'test_host', pin: '12' }))).toBeNull();
    expect(await signInLimitKey(signIn('not json'))).toBeNull();
    expect(await signInLimitKey(signIn(null, '/api/auth/signin', 'GET'))).toBeNull();
  });
});
