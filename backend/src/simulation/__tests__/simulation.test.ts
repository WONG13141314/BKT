// The pre-study simulation (plan #19): its pupils, its sessions follow the
// study's rules, and its measures are computed as RQ1 will compute them.
import { makePupil, seededRandom, trueCorrectChance, TRUE_GUESS_SLIP, type SimPupil } from '../learners';
import { oracleTier, questionsThisGame, runSession, STUDY_DESIGN, type SessionConfig } from '../session';
import { auc, classMetrics, meanAndError } from '../metrics';
import { simulateClass } from '../simulate';
import type { QuestionMix } from '../questionMix';
import { predictCorrectProbability } from '../../bkt/bkt.engine';
import { BKT_PARAMS_BY_DIFFICULTY } from '../../bkt/bkt.defaults';
import { SKILL_NAMES } from '../../features/game/game.constants';

const MIX: QuestionMix = {
  games: 1, players: 4, rounds: 12,
  perPlayer: { mean: 10, p10: 10, p50: 10, p90: 10 },
  share: { SMART_BUY: 0.25, MATH_DUEL: 0.55, CHALLENGE_CARD: 0.12, JAIL_ESCAPE: 0.08 },
  counts: [10],
};
const config = (overrides: Partial<SessionConfig> = {}): SessionConfig => ({ ...STUDY_DESIGN, policy: 'bkt', ...overrides });

describe('simulated pupils', () => {
  it('draws the same numbers from the same seed, all in [0, 1)', () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    const draws = Array.from({ length: 1000 }, () => a());
    expect(draws).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(draws.every((x) => x >= 0 && x < 1)).toBe(true);
  });

  it('answers by its hidden state: BKT-style uses the true guess and slip, gradual gets harder by tier', () => {
    const pupil = makePupil('P1', 'bkt', seededRandom(1));
    pupil.known.Addition = true;
    pupil.known.Division = false;
    expect(trueCorrectChance(pupil, 'Addition', 2)).toBeCloseTo(1 - TRUE_GUESS_SLIP[2].slip);
    expect(trueCorrectChance(pupil, 'Division', 3)).toBeCloseTo(TRUE_GUESS_SLIP[3].guess);

    const gradual = makePupil('P2', 'gradual', seededRandom(2));
    const tiers = [1, 2, 3].map((t) => trueCorrectChance(gradual, 'Subtraction', t as 1 | 2 | 3));
    expect(tiers[0]).toBeGreaterThan(tiers[1]);
    expect(tiers[1]).toBeGreaterThan(tiers[2]);
  });
});

describe('a simulated session', () => {
  const run = (overrides: Partial<SessionConfig> = {}, seed = 7, pupil: SimPupil = makePupil('P1', 'gradual', seededRandom(seed))) =>
    runSession(pupil, config(overrides), MIX, seededRandom(seed + 1));

  it('starts with an easy training round, the same for every skill, with no hints', () => {
    const { attempts } = run({ warmupPerSkill: 3 });
    const training = attempts.filter((a) => a.phase === 'training');
    expect(training).toHaveLength(12);
    expect(training.every((a) => a.tier === 1 && !a.hinted && a.context === 'WARMUP')).toBe(true);
    for (const skill of SKILL_NAMES) expect(training.filter((a) => a.skill === skill)).toHaveLength(3);
  });

  it('starts both games from the training snapshot, not from the end of game 1', () => {
    const { attempts, snapshot } = run({ questionsPerGame: 24 });
    for (const phase of ['game1', 'game2'] as const) {
      for (const skill of SKILL_NAMES) {
        const first = attempts.find((a) => a.phase === phase && a.skill === skill);
        if (first) expect(first.masteryBefore).toBeCloseTo(snapshot.mastery[skill], 12);
      }
    }
  });

  it('logs the game\'s own prediction before each answer, and learns only from independent answers', () => {
    const { attempts } = run({ hintRate: 0.5, timeoutRate: 0.2, questionsPerGame: 30 });
    for (const a of attempts) {
      expect(a.predicted).toBeCloseTo(predictCorrectProbability(a.masteryBefore, BKT_PARAMS_BY_DIFFICULTY[a.tier]), 12);
      if (!a.independent) expect(a.masteryAfter).toBe(a.masteryBefore);
      if (a.timedOut) expect(a.correct).toBe(false);
    }
    expect(attempts.some((a) => a.hinted)).toBe(true);
    expect(attempts.filter((a) => a.phase === 'game1' && a.hinted).length).toBeLessThanOrEqual(3);
  });

  it('follows the game\'s tier rules under BKT, asks only medium when fixed, and the best tier for the oracle', () => {
    const bkt = run({ policy: 'bkt', questionsPerGame: 24 }).attempts.filter((a) => a.phase !== 'training');
    expect(bkt.every((a) => a.tier === 1 || a.masteryBefore >= 0.5 || a.context === 'JAIL_ESCAPE')).toBe(true);

    expect(run({ policy: 'fixed' }).attempts.filter((a) => a.phase !== 'training').every((a) => a.tier === 2)).toBe(true);

    const pupil = makePupil('P9', 'bkt', seededRandom(9));
    const oracle = runSession(pupil, config({ policy: 'oracle', timeoutRate: 0, hintRate: 0 }), MIX, seededRandom(10));
    expect(oracle.attempts.filter((a) => a.phase !== 'training').every((a) => [1, 3].includes(a.tier))).toBe(true);
    expect(oracleTier({ ...pupil, known: { ...pupil.known, Addition: true } }, 'Addition')).toBe(3);
    expect(oracleTier({ ...pupil, known: { ...pupil.known, Addition: false } }, 'Addition')).toBe(1);
  });

  it('varies each game\'s length as real games do, around the chosen average', () => {
    const mix = { ...MIX, perPlayer: { ...MIX.perPlayer, mean: 10 }, counts: [5, 10, 15] };
    const random = seededRandom(3);
    const draws = Array.from({ length: 3000 }, () => questionsThisGame(mix, 20, random));
    expect(new Set(draws)).toEqual(new Set([10, 20, 30]));
    expect(draws.reduce((a, b) => a + b, 0) / draws.length).toBeCloseTo(20, 0);
  });
});

describe('the simulation\'s measures', () => {
  it('computes AUC by ranks', () => {
    expect(auc([0.1, 0.2, 0.8, 0.9], [false, false, true, true])).toBe(1);
    expect(auc([0.9, 0.8, 0.2, 0.1], [false, false, true, true])).toBe(0);
    expect(auc([0.5, 0.5, 0.5, 0.5], [false, true, false, true])).toBe(0.5);
  });

  it('classifies pupils as RQ1 does: independent game answers only, 10 or more', () => {
    const attempt = (pupilId: string, correct: boolean, phase: 'training' | 'game1' = 'game1', independent = true) => ({
      pupilId, phase, context: 'MATH_DUEL' as const, skill: 'Addition' as const, tier: 1 as const, correct, timedOut: false,
      hinted: !independent, independent, predicted: 0.5, masteryBefore: 0.5, masteryAfter: 0.5, trueChance: 0.5, order: 0,
    });
    const inside = [...Array(7).fill(true), ...Array(3).fill(false)].map((c) => attempt('A', c));
    const tooFew = [...Array(9).fill(true)].map((c) => attempt('B', c));
    const trainingOnly = [...Array(20).fill(false)].map((c) => attempt('C', c, 'training'));
    const hinted = [...Array(12).fill(true)].map((c) => attempt('D', c, 'game1', false));
    const m = classMetrics([...inside, ...tooFew, ...trainingOnly, ...hinted]);
    expect(m.classified).toBeCloseTo(1 / 4);
    expect(m.inRange).toBe(1);
  });

  it('gives the mean and its Monte Carlo error', () => {
    const { mean, mcse } = meanAndError([1, 2, 3, 4]);
    expect(mean).toBe(2.5);
    expect(mcse).toBeCloseTo(Math.sqrt(1.6666667 / 4), 5);
  });

  it('repeats a class exactly from the same seed, and puts Math.random back afterwards', () => {
    const before = Math.random;
    const a = simulateClass({ kind: 'bkt', config: config() }, 5, 11, MIX);
    const b = simulateClass({ kind: 'bkt', config: config() }, 5, 11, MIX);
    expect(a).toEqual(b);
    expect(Math.random).toBe(before);
  });
});
