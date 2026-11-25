import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const root = fileURLToPath(new URL('../', import.meta.url));

/** A real workerd runtime with isolated PostgreSQL. Never reads project secrets. */
export async function createTestRuntime(port = 0, { extraWorkerSource = '', roomClassName = 'MathopolyGameRoom' } = {}) {
  const postgres = new PGlite();
  await postgres.waitReady;
  // Every migration, oldest first: the same schema the live database reaches.
  const migrations = resolve(root, 'backend/prisma/migrations');
  for (const entry of (await readdir(migrations, { withFileTypes: true })).filter((item) => item.isDirectory()).map((item) => item.name).sort()) {
    await postgres.exec(await readFile(resolve(migrations, entry, 'migration.sql'), 'utf8'));
  }
  for (const skill of ['Addition', 'Subtraction', 'Multiplication', 'Division']) {
    await postgres.query('INSERT INTO skills (id, name) VALUES ($1, $2)', [`skill-${skill}`, skill]);
  }
  let unavailable = false;
  let pausedRequest;
  let queryQueue = Promise.resolve();
  const failures = [];

  function neonResult(result) {
    return {
      fields: result.fields.map((field) => ({ name: field.name, dataTypeID: field.dataTypeID })),
      rows: result.rows.map((row) => result.fields.map((field) => {
        const value = row[field.name];
        if (value === null || value === undefined) return null;
        if (value instanceof Date) return value.toISOString();
        if (field.dataTypeID === 16) return value ? 't' : 'f';
        if ([114, 3802].includes(field.dataTypeID)) return JSON.stringify(value);
        return String(value);
      })),
      rowCount: result.affectedRows ?? result.rows.length,
      command: 'SELECT', rowAsArray: true,
    };
  }

  const runtime = new Miniflare(convertV4MiniflareOptions({
    host: '127.0.0.1', port, workers: [{
    name: 'mathopoly-test',
    script: await readFile(resolve(root, '.cloudflare-test/bundle/worker.js'), 'utf8') + '\n' + extraWorkerSource, modules: true,
    compatibilityDate: '2026-10-06', compatibilityFlags: ['nodejs_compat'],
    bindings: {
      DATABASE_URL: 'postgresql://synthetic:synthetic@ep-local-test.neon.tech/synthetic?sslmode=require',
      JWT_SECRET: 'isolated-cloudflare-test-secret-at-least-32-characters',
      JWT_EXPIRES_IN: '90d',
      // Isolated runtime only: lets integration checks create a game over HTTP.
      ENABLE_HTTP_GAME_CREATION: 'true',
      // Fixtures address the host as the first seat; real games shuffle turns.
      FIXED_TURN_ORDER: 'true',
    },
    durableObjects: {
      ROOMS: { className: roomClassName, useSQLite: true },
      API: { className: 'MathopolyApi', useSQLite: true },
      PLAYERS: { className: 'MathopolyPlayerDirectory', useSQLite: true },
    },
    assets: {
      directory: resolve(root, 'frontend/dist'), binding: 'ASSETS',
      run_worker_first: ['/api/*', '/ws'],
      routerConfig: { has_user_worker: true },
      assetConfig: { not_found_handling: 'single-page-application' },
    },
    // Emulate Neon's HTTP SQL wire protocol. Every other outbound request fails.
    outboundService: async (request) => {
      const url = new URL(request.url);
      if (url.hostname !== 'api.neon.tech' || url.pathname !== '/sql'
        || !request.headers.get('neon-connection-string')?.includes('@ep-local-test.neon.tech/')) {
        throw new Error('External network is disabled in Cloudflare integration tests');
      }
      const pause = pausedRequest;
      if (pause) {
        pausedRequest = undefined;
        pause.start();
        await pause.released;
      }
      if (unavailable) return new Response(JSON.stringify({ message: 'Synthetic database outage' }), { status: 503 });
      const body = await request.json();
      const run = queryQueue.then(async () => {
        try {
          const query = async (statement, db = postgres) => neonResult(await db.query(statement.query, statement.params));
          const result = body.queries
            ? await postgres.transaction(async (tx) => {
              const results = [];
              for (const statement of body.queries) results.push(await query(statement, tx));
              return { results };
            })
            : await query(body);
          return new Response(JSON.stringify(result), { headers: { 'content-type': 'application/json' } });
        } catch (error) {
          failures.push(error);
          console.error('[isolated SQL]', error.code ?? error.name, error.message);
          return new Response(JSON.stringify({ message: error.message, code: error.code }), { status: 400 });
        }
      });
      queryQueue = run.catch(() => {});
      return run;
    },
    }],
  }));
  const url = await runtime.ready;
  return {
    runtime, postgres, url: url.origin, failures,
    setDatabaseUnavailable(value) { unavailable = value; },
    pauseNextDatabaseRequest() {
      if (pausedRequest) throw new Error('A database request is already scheduled to pause');
      let start;
      let release;
      const started = new Promise((resolve) => { start = resolve; });
      const released = new Promise((resolve) => { release = resolve; });
      pausedRequest = { start, released };
      return { started, release };
    },
    async close() { await runtime.dispose(); await postgres.close(); },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const instance = await createTestRuntime(Number(process.env.CLOUDFLARE_TEST_PORT ?? 8787));
  console.log(`Isolated Cloudflare game test server: ${instance.url}`);
  console.log('Uses temporary PostgreSQL; no real Neon data or project secrets.');
  // Study cards for trying the study pages by hand (this temporary database only).
  const cards = ['P001', 'P002', 'P003', 'P004'];
  for (const code of cards) {
    await instance.postgres.query(
      `INSERT INTO players (id, "displayName", "participantCode", "accessKey", "yearGroup") VALUES ($1, $2, $2, 'TEST', 5)`,
      [`local-${code}`, code]);
  }
  await instance.postgres.query(`INSERT INTO study_counters (name, value) VALUES ('participant', $1)`, [cards.length]);
  console.log(`Study cards: ${cards.join(', ')} (4 letters: TEST). Open ${instance.url}/study`);
  // A researcher account for the study session page (this temporary database only).
  const { default: bcrypt } = await import('bcryptjs');
  await instance.postgres.query(
    `INSERT INTO players (id, "displayName", role, username, "pinHash", "isClaimed") VALUES ('local-researcher', 'Researcher', 'ADMIN', 'researcher', $1, true)`,
    [await bcrypt.hash('123456', 10)]);
  console.log(`Researcher: sign in with username "researcher" and PIN 123456, then open ${instance.url}/researcher`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {
    await instance.close(); process.exit(0);
  });
}
