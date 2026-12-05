import {
  answersAcrossLevels,
  applyPlacementMove,
  carryOver,
  DEFAULT_LADDER_RULES,
  gateAttempts,
  fromLadderRecord,
  ladderLevels,
  ladderRecordOf,
  startLadder,
  stepLadder,
  toLadderRecord,
  type SkillLadder,
} from '../ladder';
import { INITIAL_MASTERY } from '../bkt.defaults';
import { selectChallenge } from '../bkt.selector';
import { applyAnswerToPlayer } from '../../features/game/engine/players';
import type { PlayerState } from '../../features/game/game.types';

const ready = { p: 0.96, attempts: 5, failures: 0 };

describe('ladder BKT', () => {
  describe('carry-over', () => {
    it('starts a new level from the beginner prior plus a share k of the progress below', () => {
      expect(carryOver(0.9, 0.5)).toBeCloseTo(INITIAL_MASTERY + 0.5 * (0.9 - INITIAL_MASTERY));
      expect(carryOver(0.9, 0)).toBeCloseTo(INITIAL_MASTERY);
      expect(carryOver(0.9, 1)).toBeCloseTo(0.9);
      // Never below the beginner prior.
      expect(carryOver(0.02, 0.5)).toBeCloseTo(INITIAL_MASTERY);
    });
  });

  describe('moving up', () => {
    it('moves up after a right answer once the estimate, the answers and the top tier all show mastery', () => {
      const ladder: SkillLadder = { ...startLadder(3), topTierCorrect: true };
      const step = stepLadder(ladder, ready, { isCorrect: true, tier: 2 });

      expect(step.change).toBe('UP');
      expect(step.ladder.level).toBe(4);
      expect(step.p).toBeCloseTo(carryOver(0.96));
      expect(step.attempts).toBe(0);
      expect(step.failures).toBe(0);
      // The level left behind is kept.
      expect(step.ladder.meters[3]).toEqual({ p: 0.96, attempts: 5, topTierCorrect: true });
    });

    it('counts the answer that is being stepped as the top-tier proof', () => {
      const step = stepLadder(startLadder(3), ready, { isCorrect: true, tier: 3 });
      expect(step.change).toBe('UP');
    });

    it('waits while any condition is missing', () => {
      const noTop = stepLadder(startLadder(3), ready, { isCorrect: true, tier: 2 });
      const fewAnswers = stepLadder({ ...startLadder(3), topTierCorrect: true }, { ...ready, attempts: 4 }, { isCorrect: true, tier: 3 });
      const lowEstimate = stepLadder({ ...startLadder(3), topTierCorrect: true }, { ...ready, p: 0.94 }, { isCorrect: true, tier: 3 });
      for (const step of [noTop, fewAnswers, lowEstimate]) expect(step.change).toBeNull();
      expect(noTop.ladder.topTierCorrect).toBe(false);
    });

    it('takes tier 2 as the top tier on levels 1 and 2', () => {
      const step = stepLadder(startLadder(1), ready, { isCorrect: true, tier: 2 });
      expect(step.change).toBe('UP');
      expect(step.ladder.level).toBe(2);
    });

    it('never moves above level 5', () => {
      const step = stepLadder({ ...startLadder(5), topTierCorrect: true }, ready, { isCorrect: true, tier: 3 });
      expect(step.change).toBeNull();
      expect(step.ladder.level).toBe(5);
    });

    it('returns to a level\'s own saved estimate instead of a new carry-over', () => {
      const ladder: SkillLadder = { level: 3, topTierCorrect: true, meters: { 4: { p: 0.3, attempts: 6, topTierCorrect: false } } };
      const step = stepLadder(ladder, ready, { isCorrect: true, tier: 3 });
      expect(step.p).toBe(0.3);
      expect(step.attempts).toBe(6);
    });
  });

  describe('moving down', () => {
    it('moves down after four wrong answers in a row and resumes the level below', () => {
      const ladder: SkillLadder = { level: 4, topTierCorrect: true, meters: { 3: { p: 0.97, attempts: 8, topTierCorrect: true } } };
      const step = stepLadder(ladder, { p: 0.2, attempts: 7, failures: 4 }, { isCorrect: false, tier: 1 });

      expect(step.change).toBe('DOWN');
      expect(step.ladder.level).toBe(3);
      expect(step.p).toBe(0.97);
      expect(step.attempts).toBe(8);
      expect(step.failures).toBe(0);
      // The top tier must be shown again before the next move up.
      expect(step.ladder.topTierCorrect).toBe(false);
      expect(step.ladder.meters[4]).toEqual({ p: 0.2, attempts: 7, topTierCorrect: true });
    });

    it('starts an unseen lower level from the beginner prior', () => {
      const step = stepLadder(startLadder(2), { p: 0.1, attempts: 4, failures: 4 }, { isCorrect: false, tier: 1 });
      expect(step.ladder.level).toBe(1);
      expect(step.p).toBe(INITIAL_MASTERY);
    });

    it('stays put below four wrong answers, and never below level 1', () => {
      expect(stepLadder(startLadder(3), { p: 0.1, attempts: 3, failures: 3 }, { isCorrect: false, tier: 1 }).change).toBeNull();
      expect(stepLadder(startLadder(1), { p: 0.1, attempts: 9, failures: 9 }, { isCorrect: false, tier: 1 }).change).toBeNull();
    });
  });

  describe('saving', () => {
    it('round-trips a ladder through its saved form', () => {
      const ladder: SkillLadder = { level: 4, topTierCorrect: true, meters: { 3: { p: 0.97, attempts: 8, topTierCorrect: true } } };
      const record = JSON.parse(JSON.stringify(toLadderRecord(ladder, 0.4, 2)));
      expect(fromLadderRecord(record)).toEqual({ ladder, p: 0.4, attempts: 2 });
    });

    it('ignores anything that is not a ladder record', () => {
      expect(fromLadderRecord(null)).toBeNull();
      expect(fromLadderRecord({ level: 9, meters: {} })).toBeNull();
      expect(fromLadderRecord('ladder')).toBeNull();
    });

    it('counts answers on every level', () => {
      const ladder: SkillLadder = { level: 4, topTierCorrect: false, meters: { 2: { p: 0.9, attempts: 3, topTierCorrect: true }, 3: { p: 0.9, attempts: 5, topTierCorrect: true } } };
      expect(answersAcrossLevels(ladder, 2)).toBe(10);
      expect(answersAcrossLevels(undefined, 2)).toBe(2);
    });
  });

  describe('tier unlock', () => {
    it('counts the answers on a skill at every level, so a new level does not lock the harder tiers again', () => {
      const player = {
        skillAttempts: { Addition: 1, Division: 0 },
        ladder: {
          Addition: { level: 4 as const, topTierCorrect: false, meters: { 3: { p: 0.96, attempts: 6, topTierCorrect: true } } },
          Division: startLadder(3),
        },
      };
      expect(gateAttempts(player)).toEqual({ Addition: 7, Division: 0 });
      expect(gateAttempts({ skillAttempts: { Addition: 2 } })).toEqual({ Addition: 2 });
    });
  });

  describe('placement moves', () => {
    it('carries the estimate once per level climbed, and starts a new lower level from the prior', () => {
      const up = applyPlacementMove(startLadder(3), { p: 0.6, attempts: 1 }, 5);
      expect(up.ladder.level).toBe(5);
      expect(up.p).toBeCloseTo(carryOver(carryOver(0.6)));
      expect(up.ladder.meters[3]).toEqual({ p: 0.6, attempts: 1, topTierCorrect: false });
      const down = applyPlacementMove(startLadder(3), { p: 0.2, attempts: 1 }, 1);
      expect(down.p).toBe(INITIAL_MASTERY);
      const back = applyPlacementMove(down.ladder, { p: down.p, attempts: 0 }, 3);
      expect(back.p).toBe(0.2);
      expect(back.attempts).toBe(1);
    });
  });

  describe('in the game', () => {
    function player(level: 1 | 2 | 3 | 4 | 5, overrides: Partial<PlayerState> = {}): PlayerState {
      return {
        masteryStates: { Addition: 0.96, Subtraction: 0.1, Multiplication: 0.1, Division: 0.1 },
        skillAttempts: { Addition: 4, Subtraction: 0, Multiplication: 0, Division: 0 },
        consecutiveFailures: { Addition: 0 },
        totalQuestions: 0, totalCorrect: 0, streak: 0,
        lastQuestionDifficulty: {},
        ladder: { Addition: { ...startLadder(level), topTierCorrect: true }, Subtraction: startLadder(level), Multiplication: startLadder(level), Division: startLadder(level) },
        ...overrides,
      } as PlayerState;
    }

    it('draws the question from the player\'s level for that skill', () => {
      const challenge = selectChallenge({
        masteryStates: { Addition: 0.1 }, context: 'CHALLENGE_CARD', consecutiveFailures: {},
        forceSkill: 'Addition', levelBySkill: { Addition: 2 },
      });
      expect(challenge.level).toBe(2);
      expect(challenge.difficulty).toBe(1);
    });

    it('never asks a level-1 or level-2 player for a third tier', () => {
      for (let run = 0; run < 30; run++) {
        const challenge = selectChallenge({
          masteryStates: { Addition: 0.99 }, context: 'CHALLENGE_CARD', consecutiveFailures: {},
          skillAttempts: { Addition: 20 }, forceSkill: 'Addition', levelBySkill: { Addition: 1 },
          previousDifficultyBySkill: { Addition: 2 },
        });
        expect(challenge.difficulty).toBeLessThanOrEqual(2);
      }
    });

    it('moves a player up after an independent right answer that completes mastery', () => {
      const patch = applyAnswerToPlayer(player(3), 'Addition', true, 0.97, false, false, { difficulty: 3, level: 3 });
      expect(patch.ladder?.Addition.level).toBe(4);
      expect(patch.masteryStates?.Addition).toBeCloseTo(carryOver(0.97));
      expect(patch.skillAttempts?.Addition).toBe(0);
    });

    it('does not move a player on a timeout, a hinted answer, or a shadow bot\'s answer', () => {
      const answer = { difficulty: 3 as const, level: 3 as const };
      expect(applyAnswerToPlayer(player(3), 'Addition', true, 0.97, true, false, answer).ladder).toBeUndefined();
      expect(applyAnswerToPlayer(player(3), 'Addition', true, 0.97, false, true, answer).ladder).toBeUndefined();
      const shadow = player(3, { shadow: { of: 'P01', responseTimesMs: [] } } as Partial<PlayerState>);
      expect(applyAnswerToPlayer(shadow, 'Addition', true, 0.97, false, false, answer).ladder).toBeUndefined();
    });

    it('leaves a three-tier player (no ladder) exactly as before', () => {
      const patch = applyAnswerToPlayer(player(3, { ladder: undefined }), 'Addition', true, 0.97, false, false, { difficulty: 3 });
      expect(patch.ladder).toBeUndefined();
      expect(patch.masteryStates?.Addition).toBe(0.97);
      expect(patch.skillAttempts?.Addition).toBe(5);
    });

    it('lists the levels for the selector and the saved record for an attempt', () => {
      const seat = player(3);
      expect(ladderLevels(seat)).toEqual({ Addition: 3, Subtraction: 3, Multiplication: 3, Division: 3 });
      expect(ladderLevels({})).toBeUndefined();
      expect(ladderRecordOf(seat, 'Addition')).toMatchObject({ level: 3, meters: { 3: { p: 0.96, attempts: 4, topTierCorrect: true } } });
    });
  });

  it('uses the documented default rules', () => {
    expect(DEFAULT_LADDER_RULES).toEqual({ promoteAt: 0.95, promoteMinAttempts: 5, demoteAfterFailures: 4, carryOver: 0.5 });
  });
});
