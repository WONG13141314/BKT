// ============================================
// Ladder simulation (ladder-v1), planned with ADEMP (Morris et al., 2019)
//
// Aims
//   1. Compare the ladder (five digit levels, placement, moving up and down)
//      with the original three tiers on question suitability (RQ1), for learners
//      younger than, like, and older than the planned Years 4–6 pupils.
//   2. Choose the carry-over share k and the move-up line.
// Data-generating mechanisms
//   Three populations (younger, Years 4–6, older), each of two learner types:
//     - 'chain': BKT-style with prerequisites. Each skill has a highest known
//       level; levels up to it are answered with 1 − slip, higher ones with a
//       guess. Practising the next level may teach it (true learn rate).
//     - 'gradual': an item-response learner whose chance of a right answer
//       falls with the cell's difficulty and whose ability grows a little with
//       each practice.
//   A cell is a level and a tier. Its difficulty adds a step per digit and per
//   tier; the three cells the original tiers used keep their original values,
//   so the three-tier game meets exactly the difficulties of the first
//   simulation. Contexts, hints and timeouts follow the study design.
// Estimands and performance measures
//   Per class of 120: the RQ1 measures (share of pupils within 60–85% correct,
//   below, above) and, per question, the share whose true chance of a right
//   answer lies within 60–85%. Means over repetitions with Monte Carlo errors.
// Methods
//   'three-tier' (the original game), 'ladder' (this version), and 'oracle'
//   (any of the 13 cells, nearest to a 72.5% chance, knowing the true skill),
//   on the same pupils (matched seeds), over the study length (training then
//   two games from the snapshot) and a longer free-play run (six games in a row).
//
// Usage (from backend/):
//   npx tsx src/simulation/ladderStudy.ts --reps 100 --grid-reps 40 --out ../analysis/output/simulation-ladder
// ============================================
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { initializeGameState } from '../features/game/engine/setup';
import { applyAnswerToPlayer, rememberIssuedQuestion, updatePlayerMastery } from '../features/game/engine/players';
import { getAdjustedParams, selectChallenge } from '../bkt/bkt.selector';
import { predictCorrectProbability, updateMastery } from '../bkt/bkt.engine';
import { BKT_PARAMS_BY_DIFFICULTY, INITIAL_MASTERY } from '../bkt/bkt.defaults';
import {
  applyPlacementMove, DEFAULT_LADDER_RULES, gateAttempts, LADDER_LEVELS, ladderLevels, ladderRecordOf,
  startLadder, tiersAt, TOP_LEVEL, toLadderRecord, type LadderRules, type LadderState, type Level, type SkillLadderRecord,
} from '../bkt/ladder';
import { firstPlacementLevel, nextPlacementLevel, placementBelief, type PlacementAnswer } from '../bkt/placement';
import { MAX_HINTS_PER_MATCH, SKILL_NAMES, type SkillName } from '../features/game/game.constants';
import type { MathChallenge, PlayerState } from '../features/game/game.types';
import { GRADUAL_GAIN, normal, seededRandom, shuffle, SKILL_SHIFT, TRUE_GUESS_SLIP, TRUE_LEARN, type Random, type Tier } from './learners';
import { drawContext, questionsThisGame, STUDY_DESIGN, type SimAttempt } from './session';
import { classMetrics, meanAndError, TARGET_HIGH, TARGET_LOW, type ClassMetrics } from './metrics';
import { measureQuestionMix, type QuestionMix } from './questionMix';

export type Population = 'younger' | 'primary' | 'older';
export type LadderKind = 'chain' | 'gradual';
export type LadderPolicy = 'three-tier' | 'ladder' | 'oracle';
export type Length = 'study' | 'long';

/** Ability shift of each population on the learners' scale (an assumption; see the report). */
export const POPULATION_SHIFT: Record<Population, number> = { younger: -2.0, primary: 0, older: 2.0 };

/** Difficulty added by one more digit level and by one more tier (assumptions, equal by default). */
export const DIGIT_STEP = 0.6;
export const TIER_STEP = 0.6;
/** The original tiers' cells keep the first simulation's difficulties (learners.ts). */
const ANCHORS: Record<string, number> = { '3-1': -1.0, '4-2': 0.3, '5-3': 1.4 };

export function cellDifficulty(level: Level, tier: Tier): number {
  return ANCHORS[`${level}-${tier}`] ?? -1.0 + DIGIT_STEP * (level - 3) + TIER_STEP * (tier - 1);
}

/** Every level and tier the ladder can ask: 2 + 2 + 3 + 3 + 3 = 13 cells. */
export const CELLS: Array<{ level: Level; tier: Tier }> = LADDER_LEVELS.flatMap((level) =>
  (tiersAt(level) === 2 ? [1, 2] : [1, 2, 3]).map((tier) => ({ level, tier: tier as Tier })));

const GRADUAL_GUESS = 0.22;
const GRADUAL_SLIP = 0.04;
const logistic = (x: number) => 1 / (1 + Math.exp(-x));
const ORACLE_TARGET = 0.725;

export interface LadderPupil {
  id: string;
  kind: LadderKind;
  theta: Record<SkillName, number>;
  /** Chain learners: the highest level known for each skill (0 = none). */
  top: Record<SkillName, number>;
  /** Primary pupils only: Year 4, 5 or 6. */
  yearGroup?: 4 | 5 | 6;
}

export function makeLadderPupil(id: string, kind: LadderKind, population: Population, random: Random): LadderPupil {
  const yearGroup = population === 'primary' ? (4 + Math.floor(random() * 3)) as 4 | 5 | 6 : undefined;
  const yearShift = yearGroup ? (yearGroup - 5) * 0.3 : 0;
  const ability = normal(random) + POPULATION_SHIFT[population] + yearShift;
  const theta = {} as Record<SkillName, number>;
  const top = {} as Record<SkillName, number>;
  for (const skill of SKILL_NAMES) {
    theta[skill] = ability + normal(random) * 0.5 - SKILL_SHIFT[skill];
    // A chain learner knows each level whose hardest tier is within their reach.
    top[skill] = LADDER_LEVELS.filter((level) => cellDifficulty(level, tiersAt(level)) <= theta[skill]).length;
  }
  return { id, kind, theta, top, ...(yearGroup ? { yearGroup } : {}) };
}

export function ladderTrueChance(pupil: LadderPupil, skill: SkillName, level: Level, tier: Tier): number {
  if (pupil.kind === 'chain') {
    const { guess, slip } = TRUE_GUESS_SLIP[tier];
    return level <= pupil.top[skill] ? 1 - slip : guess;
  }
  return GRADUAL_GUESS + (1 - GRADUAL_GUESS - GRADUAL_SLIP) * logistic(1.7 * (pupil.theta[skill] - cellDifficulty(level, tier)));
}

function practiseAt(pupil: LadderPupil, skill: SkillName, level: Level, random: Random): void {
  if (pupil.kind === 'chain') {
    if (level === pupil.top[skill] + 1 && random() < TRUE_LEARN) pupil.top[skill] = level;
  } else {
    pupil.theta[skill] += GRADUAL_GAIN;
  }
}

function oracleCell(pupil: LadderPupil, skill: SkillName): { level: Level; tier: Tier } {
  return CELLS.reduce((best, cell) =>
    Math.abs(ladderTrueChance(pupil, skill, cell.level, cell.tier) - ORACLE_TARGET) <
      Math.abs(ladderTrueChance(pupil, skill, best.level, best.tier) - ORACLE_TARGET) ? cell : best);
}

export interface LadderAttempt extends SimAttempt {
  level: Level;
  /** The level after this answer (a move up or down shows here). */
  levelAfter: Level;
  /** The ladder as the game saves it with the attempt (ladder players only). */
  ladderAfter?: SkillLadderRecord;
}

/**
 * Placement rules compared here. The game uses only 'bayes' (bkt/placement.ts);
 * the other two exist only in this simulation, as the alternatives it rejected:
 *   - 'staircase': one level up after a right answer, one down after a wrong
 *     one (Levitt, 1971), from level 2. With three answers it can never end on
 *     level 4.
 *   - 'bayes-next': the Bayesian search, but placed one level above the most
 *     likely level.
 */
export type PlacementRule = 'staircase' | 'bayes' | 'bayes-next';
const GAME_PLACEMENT: PlacementRule = 'bayes';

/**
 * Which answers unlock harder tiers. The game counts a skill's answers on every
 * level ('skill', bkt/ladder.ts gateAttempts); 'level' counts the current level
 * only, the alternative this simulation rejected.
 */
export type GateCount = 'level' | 'skill';
const GAME_GATE: GateCount = 'skill';

function staircaseMove(level: Level, isCorrect: boolean): Level {
  return (isCorrect ? Math.min(TOP_LEVEL, level + 1) : Math.max(1, level - 1)) as Level;
}

export function firstLevel(rule: PlacementRule): Level {
  return rule === 'staircase' ? 2 : firstPlacementLevel();
}

export function nextLevel(answers: readonly PlacementAnswer[], remaining: number, rule: PlacementRule): Level {
  if (rule === 'staircase') {
    const last = answers[answers.length - 1];
    return last ? staircaseMove(last.level, last.isCorrect) : firstLevel(rule);
  }
  if (rule === 'bayes-next' && remaining === 0) {
    const belief = placementBelief(answers);
    return Math.min(TOP_LEVEL, Math.max(1, belief.indexOf(Math.max(...belief)) + 1)) as Level;
  }
  return nextPlacementLevel(answers, remaining);
}

export interface LadderConfig {
  policy: LadderPolicy;
  length: Length;
  rules: LadderRules;
  /** How the training round places each skill (default: the game's rule). */
  placement?: PlacementRule;
  /** Which answers unlock harder tiers (default: the game's rule). */
  gate?: GateCount;
}

export interface LadderSnapshot {
  mastery: Record<string, number>;
  attempts: Record<string, number>;
  ladder?: LadderState;
}

function seat(snapshot: LadderSnapshot): PlayerState {
  return initializeGameState('game_LADDER_SIM', [{
    id: 'pupil', playerId: 'pupil', name: 'Sim', color: '#000', order: 0,
    masteryPriors: snapshot.mastery, attemptPriors: snapshot.attempts,
    ...(snapshot.ladder ? { ladderPriors: snapshot.ladder } : {}),
  }]).players[0];
}

/** One pupil: a training round (three easy questions, or placement on the ladder), then the games. */
export function runLadderSession(
  pupil: LadderPupil, config: LadderConfig, mix: QuestionMix, random: Random, out?: { snapshot?: LadderSnapshot },
): LadderAttempt[] {
  const attempts: LadderAttempt[] = [];
  const design = STUDY_DESIGN;
  const usesLadder = config.policy !== 'three-tier';
  let order = 0;

  // ---- Training round: no hints; a timeout is no evidence. ----
  const mastery: Record<string, number> = Object.fromEntries(SKILL_NAMES.map((s) => [s, INITIAL_MASTERY]));
  const counted: Record<string, number> = Object.fromEntries(SKILL_NAMES.map((s) => [s, 0]));
  const placement = config.placement ?? GAME_PLACEMENT;
  const ladder: LadderState = Object.fromEntries(SKILL_NAMES.map((s) => [s, startLadder(firstLevel(placement))]));
  const placed: Record<string, PlacementAnswer[]> = Object.fromEntries(SKILL_NAMES.map((s) => [s, []]));
  const easy = BKT_PARAMS_BY_DIFFICULTY[1];
  for (let round = 0; round < design.warmupPerSkill; round++) {
    for (const skill of shuffle([...SKILL_NAMES], random)) {
      const level: Level = usesLadder ? ladder[skill].level : 3;
      const before = mastery[skill];
      const trueChance = ladderTrueChance(pupil, skill, level, 1);
      const timedOut = random() < design.timeoutRate;
      const correct = !timedOut && random() < trueChance;
      if (!timedOut) practiseAt(pupil, skill, level, random);
      const after = timedOut ? before : updateMastery(before, correct, easy);
      if (!timedOut) counted[skill]++;
      mastery[skill] = after;
      if (usesLadder) {
        placed[skill].push({ level, isCorrect: correct });
        const target = nextLevel(placed[skill], design.warmupPerSkill - round - 1, placement);
        const moved = applyPlacementMove(ladder[skill], { p: after, attempts: counted[skill] }, target, config.rules.carryOver);
        ladder[skill] = moved.ladder;
        mastery[skill] = moved.p;
        counted[skill] = moved.attempts;
      }
      attempts.push({
        pupilId: pupil.id, phase: 'training', context: 'WARMUP', skill, tier: 1, level, correct, timedOut, hinted: false,
        independent: !timedOut, predicted: predictCorrectProbability(before, easy), masteryBefore: before,
        masteryAfter: mastery[skill], trueChance, order: order++,
        levelAfter: usesLadder ? ladder[skill].level : level,
        ...(usesLadder ? { ladderAfter: toLadderRecord(ladder[skill], mastery[skill], counted[skill]) } : {}),
      });
    }
  }
  const snapshot: LadderSnapshot = { mastery: { ...mastery }, attempts: { ...counted }, ...(usesLadder ? { ladder: structuredClone(ladder) } : {}) };

  if (out) out.snapshot = structuredClone(snapshot);

  // ---- Games: the study plays two from the snapshot; the long run plays six in a row. ----
  const games = config.length === 'study' ? 2 : 6;
  let player = seat(snapshot);
  for (let game = 0; game < games; game++) {
    if (config.length === 'study') player = seat(snapshot);
    let hintsUsed = 0;
    const questions = questionsThisGame(mix, Math.round(mix.perPlayer.mean), random);
    for (let q = 0; q < questions; q++) {
      const context = drawContext(mix, random);
      const themed = context === 'SMART_BUY' || context === 'MATH_DUEL';
      const chosen: MathChallenge = selectChallenge({
        masteryStates: player.masteryStates,
        context,
        consecutiveFailures: player.consecutiveFailures,
        skillAttempts: config.gate === 'level' ? player.skillAttempts : gateAttempts(player),
        propertySkillTheme: themed && random() < 0.6 ? SKILL_NAMES[Math.floor(random() * SKILL_NAMES.length)] : undefined,
        recentQuestionFingerprints: player.recentQuestionFingerprints,
        recentSkillHistory: player.recentIssuedSkills,
        previousDifficultyBySkill: player.lastQuestionDifficulty,
        ...(config.policy === 'ladder' ? { levelBySkill: ladderLevels(player) } : {}),
      });
      const skill = chosen.skillName;
      const cell = config.policy === 'oracle' ? oracleCell(pupil, skill)
        : config.policy === 'ladder' ? { level: chosen.level!, tier: chosen.difficulty }
        : { level: (chosen.difficulty + 2) as Level, tier: chosen.difficulty };
      player = rememberIssuedQuestion(player, { ...chosen, difficulty: cell.tier });

      const before = player.masteryStates[skill];
      const predicted = predictCorrectProbability(before, getAdjustedParams(cell.tier));
      const trueChance = ladderTrueChance(pupil, skill, cell.level, cell.tier);
      const hinted = hintsUsed < MAX_HINTS_PER_MATCH && random() < design.hintRate;
      if (hinted) hintsUsed++;
      const timedOut = random() < design.timeoutRate;
      const correct = !timedOut && random() < (hinted ? trueChance + (1 - trueChance) / 3 : trueChance);
      if (!timedOut) practiseAt(pupil, skill, cell.level, random);

      const { newMastery } = updatePlayerMastery(player, skill, correct, cell.tier, timedOut, hinted);
      player = {
        ...player,
        ...applyAnswerToPlayer(player, skill, correct, newMastery, timedOut, hinted,
          config.policy === 'ladder' ? { difficulty: cell.tier, level: cell.level } : undefined, config.rules),
      };
      attempts.push({
        pupilId: pupil.id, phase: game === 0 ? 'game1' : 'game2', context, skill, tier: cell.tier, level: cell.level,
        correct, timedOut, hinted, independent: !timedOut && !hinted, predicted, masteryBefore: before,
        masteryAfter: player.masteryStates[skill], trueChance, order: order++,
        levelAfter: config.policy === 'ladder' ? player.ladder?.[skill]?.level ?? cell.level : cell.level,
        ...(config.policy === 'ladder' ? { ladderAfter: ladderRecordOf(player, skill) } : {}),
      });
    }
  }
  return attempts;
}

export interface LadderMetrics extends ClassMetrics {
  /** Share of in-game questions whose true chance of a right answer is within 60–85%. */
  questionsInBand: number;
  /** Share of in-game questions that are too easy (above 85%) or too hard (below 60%). */
  questionsTooEasy: number;
  questionsTooHard: number;
  /** Mean digit level of in-game questions. */
  meanLevel: number;
}

export function ladderMetrics(attempts: LadderAttempt[]): LadderMetrics {
  const inGame = attempts.filter((a) => a.phase !== 'training');
  const share = (test: (a: LadderAttempt) => boolean) => inGame.length ? inGame.filter(test).length / inGame.length : NaN;
  return {
    ...classMetrics(attempts),
    questionsInBand: share((a) => a.trueChance >= TARGET_LOW && a.trueChance <= TARGET_HIGH),
    questionsTooEasy: share((a) => a.trueChance > TARGET_HIGH),
    questionsTooHard: share((a) => a.trueChance < TARGET_LOW),
    meanLevel: inGame.length ? inGame.reduce((s, a) => s + a.level, 0) / inGame.length : NaN,
  };
}

export interface LadderCondition {
  population: Population;
  kind: LadderKind;
  config: LadderConfig;
}

export function simulateLadderClass(condition: LadderCondition, pupils: number, seed: number, mix: QuestionMix): LadderAttempt[] {
  const random = seededRandom(seed);
  const restore = Math.random;
  Math.random = seededRandom(seed ^ 0x5bd1e995);
  try {
    const attempts: LadderAttempt[] = [];
    for (let i = 0; i < pupils; i++) {
      const pupil = makeLadderPupil(`P${String(i + 1).padStart(3, '0')}`, condition.kind, condition.population, seededRandom(seed * 1000 + i));
      attempts.push(...runLadderSession(pupil, condition.config, mix, random));
    }
    return attempts;
  } finally {
    Math.random = restore;
  }
}

function args(): Record<string, string> {
  const out: Record<string, string> = {};
  const list = process.argv.slice(2);
  for (let i = 0; i < list.length; i += 2) out[list[i].replace(/^--/, '')] = list[i + 1];
  return out;
}

const MEASURES: Array<keyof LadderMetrics> = [
  'inRange', 'below', 'above', 'classified', 'questionsInBand', 'questionsTooEasy', 'questionsTooHard', 'meanLevel', 'auc',
];

async function main() {
  const a = args();
  const reps = Number(a.reps ?? 100);
  const gridReps = Number(a['grid-reps'] ?? 40);
  const pupils = Number(a.pupils ?? 120);
  const seed = Number(a.seed ?? 20261205);
  const out = resolve(a.out ?? '../analysis/output/simulation-ladder');
  mkdirSync(out, { recursive: true });
  const started = Date.now();
  const log = (text: string) => console.log(`[${Math.round((Date.now() - started) / 1000)}s] ${text}`);

  const mix = await measureQuestionMix(Number(a['mix-games'] ?? 300), 12);
  log(`question mix: ${mix.perPlayer.mean.toFixed(1)} questions per player per 12-round game`);

  const only = a.only;
  const rows: string[] = [`experiment,population,kind,policy,placement,gate,length,carryOver,promoteAt,rep,${MEASURES.join(',')}`];
  const summary: Array<{ label: string; condition: LadderCondition; values: Record<string, number[]> }> = [];
  const run = (experiment: string, condition: LadderCondition, count: number, base: number) => {
    const values: Record<string, number[]> = Object.fromEntries(MEASURES.map((m) => [m, []]));
    for (let r = 0; r < count; r++) {
      const metrics = ladderMetrics(simulateLadderClass(condition, pupils, base + r, mix));
      for (const m of MEASURES) values[m].push(metrics[m]);
      const c = condition;
      rows.push([experiment, c.population, c.kind, c.config.policy, c.config.placement ?? GAME_PLACEMENT, c.config.gate ?? GAME_GATE, c.config.length, c.config.rules.carryOver,
        c.config.rules.promoteAt, r, ...MEASURES.map((m) => metrics[m])].join(','));
    }
    summary.push({ label: experiment, condition, values });
  };

  // 1. Main comparison: same pupils (seeds) under each policy.
  if (!only || only === 'main') for (const length of ['study', 'long'] as Length[]) {
    for (const population of ['younger', 'primary', 'older'] as Population[]) {
      for (const kind of ['chain', 'gradual'] as LadderKind[]) {
        for (const policy of ['three-tier', 'ladder', 'oracle'] as LadderPolicy[]) {
          run('main', { population, kind, config: { policy, length, rules: DEFAULT_LADDER_RULES } }, reps, seed);
        }
        log(`main ${length}/${population}/${kind} done`);
      }
    }
  }

  // 1b. Placement rule: same pupils under each training-round rule, ladder, study length.
  if (!only || only === 'placement') for (const population of ['younger', 'primary', 'older'] as Population[]) {
    for (const kind of ['chain', 'gradual'] as LadderKind[]) {
      for (const placement of ['staircase', 'bayes', 'bayes-next'] as PlacementRule[]) {
        run('placement', { population, kind, config: { policy: 'ladder', length: 'study', rules: DEFAULT_LADDER_RULES, placement } }, reps, seed + 9_000_000);
      }
      log(`placement ${population}/${kind} done`);
    }
  }

  // 1c. Tier unlock: answers at the current level only, or on the skill at any level.
  if (!only || only === 'gate') for (const length of ['study', 'long'] as Length[]) {
    for (const population of ['younger', 'primary', 'older'] as Population[]) {
      for (const kind of ['chain', 'gradual'] as LadderKind[]) {
        for (const gate of ['level', 'skill'] as GateCount[]) {
          run('gate', { population, kind, config: { policy: 'ladder', length, rules: DEFAULT_LADDER_RULES, gate } }, reps, seed + 13_000_000);
        }
        log(`gate ${length}/${population}/${kind} done`);
      }
    }
  }

  // 2. Grid: carry-over share k and the move-up line, ladder only, long run.
  if (!only || only === 'grid') for (const population of ['younger', 'primary', 'older'] as Population[]) {
    for (const kind of ['chain', 'gradual'] as LadderKind[]) {
      for (const carryOver of [0, 0.25, 0.5, 0.75]) {
        for (const promoteAt of [0.85, 0.95]) {
          run('grid', { population, kind, config: { policy: 'ladder', length: 'long', rules: { ...DEFAULT_LADDER_RULES, carryOver, promoteAt } } }, gridReps, seed + 5_000_000);
        }
      }
      log(`grid ${population}/${kind} done`);
    }
  }

  writeFileSync(join(out, 'ladder-reps.csv'), rows.join('\n'));
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  const cell = (values: number[], percent: boolean) => {
    const { mean, mcse } = meanAndError(values);
    return percent ? `${pct(mean)} (±${(mcse * 100).toFixed(2)})` : `${mean.toFixed(2)} (±${mcse.toFixed(2)})`;
  };
  const head = '| Length | Population | Learner | Policy | Placement | Unlock | k | Move-up | Pupils in 60–85% | Below | Above | Questions in 60–85% | Too easy | Too hard | Mean level |';
  const rule = '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|';
  const line = (s: (typeof summary)[number]) => `| ${s.condition.config.length} | ${s.condition.population} | ${s.condition.kind} | ${s.condition.config.policy} | ${s.condition.config.policy === 'three-tier' ? '–' : s.condition.config.placement ?? GAME_PLACEMENT} | ${s.condition.config.policy === 'three-tier' ? '–' : s.condition.config.gate ?? GAME_GATE} | ${s.condition.config.rules.carryOver} | ${s.condition.config.rules.promoteAt} | ${cell(s.values.inRange, true)} | ${cell(s.values.below, true)} | ${cell(s.values.above, true)} | ${cell(s.values.questionsInBand, true)} | ${cell(s.values.questionsTooEasy, true)} | ${cell(s.values.questionsTooHard, true)} | ${cell(s.values.meanLevel, false)} |`;
  const report = [
    '# Ladder simulation results', '',
    `${reps} repetitions of ${pupils} pupils per main condition, ${gridReps} per grid condition; seed ${seed}.`,
    `Question mix: ${mix.perPlayer.mean.toFixed(1)} questions per player per 12-round game. Values are means (± Monte Carlo SE).`, '',
    '## Main comparison', '', head, rule, ...summary.filter((s) => s.label === 'main').map(line), '',
    '## Placement rule (ladder, study length)', '', head, rule, ...summary.filter((s) => s.label === 'placement').map(line), '',
    '## Tier unlock (ladder)', '', head, rule, ...summary.filter((s) => s.label === 'gate').map(line), '',
    '## Grid: carry-over k and move-up line (ladder, long run)', '', head, rule, ...summary.filter((s) => s.label === 'grid').map(line), '',
  ].join('\n');
  writeFileSync(join(out, 'ladder-summary.md'), report);
  log(`wrote ${join(out, 'ladder-summary.md')}`);
}

// Run only when started directly, not when a test imports this file.
if (process.argv[1] && /ladderStudy\.ts$/.test(process.argv[1])) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
