// ============================================
// Pre-study simulation (plan #19), planned with ADEMP (Morris et al., 2019)
//
// Aims
//   1. Give RQ1 a comparison: the game's real BKT selection against fixed
//      medium questions and an oracle that knows each pupil's true skill.
//   2. Choose the training-round size and the number of questions per game.
//   3. Write datasets the size of the study, for checking that pyBKT recovers
//      known parameters (RQ3 feasibility; analysis/sim_recovery.py).
// Data-generating mechanisms
//   Two learner types ('bkt' and 'gradual', see learners.ts), mixed ability
//   across Years 4–6, hints and timeouts at plausible rates; the questions'
//   events drawn from bot-only games on the real engine (questionMix.ts).
// Estimands and performance measures
//   Per class of 120 pupils, as RQ1 measures it (metrics.ts): the share of
//   pupils within 60–85% correct, below and above it, the share with enough
//   answers to be classified, and the game's prediction accuracy. Each is
//   reported as the mean over repetitions with its Monte Carlo standard error.
// Methods
//   'bkt' (the game as built), 'fixed' (always medium), 'oracle' (true skill),
//   on the same simulated pupils (matched seeds).
//
// Usage (from backend/):
//   npx tsx src/simulation/simulate.ts --reps 500 --grid-reps 200 --recovery 50 --out ../analysis/output/simulation
// ============================================
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { makePupil, seededRandom, TRUE_GUESS_SLIP, TRUE_LEARN, type LearnerKind } from './learners';
import { runSession, STUDY_DESIGN, type Policy, type SessionConfig, type SimAttempt } from './session';
import { classMetrics, meanAndError, type ClassMetrics } from './metrics';
import { measureQuestionMix, type QuestionMix } from './questionMix';
import { SKILL_NAMES } from '../features/game/game.constants';

export interface Condition {
  kind: LearnerKind;
  config: SessionConfig;
}

export interface ConditionResult {
  condition: Condition;
  reps: ClassMetrics[];
}

/** One class of pupils through one condition. The same seed gives the same pupils in every condition. */
export function simulateClass(condition: Condition, pupils: number, seed: number, mix: QuestionMix): SimAttempt[] {
  const random = seededRandom(seed);
  const restore = Math.random;
  // The game's own selector draws with Math.random: seed it too, so a run can be repeated exactly.
  Math.random = seededRandom(seed ^ 0x5bd1e995);
  try {
    const attempts: SimAttempt[] = [];
    const roster = Array.from({ length: pupils }, (_, i) => makePupil(`P${String(i + 1).padStart(3, '0')}`, condition.kind, seededRandom(seed * 1000 + i)));
    for (const pupil of roster) attempts.push(...runSession(pupil, condition.config, mix, random).attempts);
    return attempts;
  } finally {
    Math.random = restore;
  }
}

export function runCondition(condition: Condition, reps: number, pupils: number, seed: number, mix: QuestionMix): ConditionResult {
  const results: ClassMetrics[] = [];
  for (let r = 0; r < reps; r++) results.push(classMetrics(simulateClass(condition, pupils, seed + r, mix)));
  return { condition, reps: results };
}

const MEASURES: Array<keyof ClassMetrics> = ['inRange', 'below', 'above', 'classified', 'answers', 'skillClassified', 'distance', 'auc', 'predictionError'];
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const cell = (values: number[], asPercent: boolean) => {
  const { mean, mcse } = meanAndError(values);
  return asPercent ? `${pct(mean)} (±${(mcse * 100).toFixed(2)})` : `${mean.toFixed(3)} (±${mcse.toFixed(3)})`;
};

function describe(c: Condition): string {
  return `${c.kind},${c.config.policy},${c.config.warmupPerSkill},${c.config.questionsPerGame}`;
}

function table(results: ConditionResult[], columns: Array<[string, (r: ConditionResult) => string]>): string {
  const head = `| ${columns.map(([name]) => name).join(' | ')} |`;
  const rule = `|${columns.map(() => '---').join('|')}|`;
  return [head, rule, ...results.map((r) => `| ${columns.map(([, value]) => value(r)).join(' | ')} |`)].join('\n');
}

function args(): Record<string, string> {
  const out: Record<string, string> = {};
  const list = process.argv.slice(2);
  for (let i = 0; i < list.length; i += 2) out[list[i].replace(/^--/, '')] = list[i + 1];
  return out;
}

async function main() {
  const a = args();
  const reps = Number(a.reps ?? 500);
  const gridReps = Number(a['grid-reps'] ?? 200);
  const recovery = Number(a.recovery ?? 50);
  const pupils = Number(a.pupils ?? 120);
  const seed = Number(a.seed ?? 20261201);
  const out = resolve(a.out ?? '../analysis/output/simulation');
  mkdirSync(join(out, 'recovery'), { recursive: true });
  const started = Date.now();
  const log = (text: string) => console.log(`[${Math.round((Date.now() - started) / 1000)}s] ${text}`);

  // How many questions a real 12-round game gives each player, and from which events.
  const mix = await measureQuestionMix(Number(a['mix-games'] ?? 400), 12);
  const mixByRounds: Record<number, QuestionMix['perPlayer']> = {};
  for (const rounds of [8, 12, 16, 20]) mixByRounds[rounds] = (await measureQuestionMix(200, rounds)).perPlayer;
  writeFileSync(join(out, 'question-mix.json'), JSON.stringify({ twelveRounds: { ...mix, counts: undefined }, byRounds: mixByRounds }, null, 2));
  log(`question mix: ${mix.perPlayer.mean.toFixed(1)} questions per player per 12-round game`);

  // 1. The comparison for RQ1, at the study design.
  const design = { ...STUDY_DESIGN, questionsPerGame: Math.round(mix.perPlayer.mean) };
  const main: ConditionResult[] = [];
  for (const kind of ['bkt', 'gradual'] as LearnerKind[]) {
    for (const policy of ['bkt', 'fixed', 'oracle'] as Policy[]) {
      main.push(runCondition({ kind, config: { ...design, policy } }, reps, pupils, seed, mix));
      log(`main ${kind}/${policy} done`);
    }
  }

  // 2. Training size and questions per game, for the game as built.
  const grid: ConditionResult[] = [];
  for (const kind of ['bkt', 'gradual'] as LearnerKind[]) {
    for (const warmupPerSkill of [2, 3, 4]) {
      for (const questionsPerGame of [8, 10, 12, 16, 24]) {
        grid.push(runCondition({ kind, config: { ...design, policy: 'bkt', warmupPerSkill, questionsPerGame } }, gridReps, pupils, seed + 7_000_000, mix));
      }
    }
    log(`grid ${kind} done`);
  }

  // 3. Study-sized datasets from BKT-style learners, with the truth, for pyBKT.
  for (let r = 0; r < recovery; r++) {
    const attempts = simulateClass({ kind: 'bkt', config: { ...design, policy: 'bkt' } }, pupils, seed + 9_000_000 + r, mix);
    const roster = Array.from({ length: pupils }, (_, i) => makePupil(`P${String(i + 1).padStart(3, '0')}`, 'bkt', seededRandom((seed + 9_000_000 + r) * 1000 + i)));
    const startKnown = Object.fromEntries(SKILL_NAMES.map((s) => [s, roster.reduce((t, p) => t + p.startKnownChance[s], 0) / roster.length]));
    const lines = ['pupil,order,phase,skill,tier,correct,independent,timedOut,hinted,predicted'];
    for (const x of attempts) lines.push([x.pupilId, x.order, x.phase, x.skill, x.tier, x.correct ? 1 : 0, x.independent ? 1 : 0, x.timedOut ? 1 : 0, x.hinted ? 1 : 0, x.predicted.toFixed(6)].join(','));
    const name = `rep-${String(r + 1).padStart(3, '0')}`;
    writeFileSync(join(out, 'recovery', `${name}.csv`), lines.join('\n') + '\n');
    writeFileSync(join(out, 'recovery', `${name}.truth.json`), JSON.stringify({ learn: TRUE_LEARN, guessSlip: TRUE_GUESS_SLIP, startKnown }, null, 2));
  }
  log(`${recovery} recovery datasets written`);

  // Results: every repetition, and the summary.
  const rows = [`kind,policy,warmupPerSkill,questionsPerGame,rep,${MEASURES.join(',')}`];
  for (const result of [...main, ...grid]) {
    result.reps.forEach((m, i) => rows.push(`${describe(result.condition)},${i + 1},${MEASURES.map((k) => m[k]).join(',')}`));
  }
  writeFileSync(join(out, 'simulation-results.csv'), rows.join('\n') + '\n');

  const values = (r: ConditionResult, key: keyof ClassMetrics) => r.reps.map((m) => m[key]);
  const summary = [
    '# Pre-study simulation results',
    '',
    `Seed ${seed}; ${pupils} simulated pupils per class; ${reps} classes per main condition, ${gridReps} per grid condition.`,
    'Each cell is the mean over classes with its Monte Carlo standard error in brackets.',
    '',
    '## Questions in a real game (bot-only games on the engine)',
    '',
    `In a 12-round, four-player game a player meets ${mix.perPlayer.mean.toFixed(1)} questions on average`,
    `(10th–90th percentile ${mix.perPlayer.p10}–${mix.perPlayer.p90}). Events: ` +
      Object.entries(mix.share).map(([k, v]) => `${k} ${pct(v)}`).join(', ') + '.',
    '',
    '| Rounds | Mean questions per player | 10th–90th percentile |',
    '|---|---|---|',
    ...Object.entries(mixByRounds).map(([rounds, p]) => `| ${rounds} | ${p.mean.toFixed(1)} | ${p.p10}–${p.p90} |`),
    '',
    `## 1. RQ1 comparison (training ${design.warmupPerSkill} per skill, ${design.questionsPerGame} questions per game)`,
    '',
    table(main, [
      ['Learners', (r) => r.condition.kind],
      ['Policy', (r) => r.condition.config.policy],
      ['Within 60–85%', (r) => cell(values(r, 'inRange'), true)],
      ['Below 60%', (r) => cell(values(r, 'below'), true)],
      ['Above 85%', (r) => cell(values(r, 'above'), true)],
      ['Classified (≥10 answers)', (r) => cell(values(r, 'classified'), true)],
      ['Prediction AUC', (r) => cell(values(r, 'auc'), false)],
    ]),
    '',
    '## 2. Training size and questions per game (the game as built)',
    '',
    table(grid, [
      ['Learners', (r) => r.condition.kind],
      ['Training per skill', (r) => String(r.condition.config.warmupPerSkill)],
      ['Questions per game', (r) => String(r.condition.config.questionsPerGame)],
      ['Within 60–85%', (r) => cell(values(r, 'inRange'), true)],
      ['Classified (≥10 answers)', (r) => cell(values(r, 'classified'), true)],
      ['Pupil–skills with ≥5 answers', (r) => cell(values(r, 'skillClassified'), true)],
      ['Prediction AUC', (r) => cell(values(r, 'auc'), false)],
    ]),
    '',
    '## 3. Parameter recovery',
    '',
    `${recovery} study-sized datasets from BKT-style learners are in recovery/; run analysis/sim_recovery.py.`,
    '',
    'Simulated learners are not real pupils (Käser & Alexandron, 2024): these results support the design and say nothing about engagement.',
  ].join('\n');
  writeFileSync(join(out, 'simulation-summary.md'), summary + '\n');
  log(`done: ${join(out, 'simulation-summary.md')}`);
}

// Run only when started directly, not when a test imports this file.
if (process.argv[1] && /simulate\.ts$/.test(process.argv[1])) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
