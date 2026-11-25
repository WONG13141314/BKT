import { selectChallenge, getAdjustedParams } from '../bkt.selector';
import { SKILL_NAMES } from '../../features/game/game.types';
import { ACTIVE_SKILL_NAMES } from '../../features/game/game.constants';
import { BKT_PARAMS_BY_DIFFICULTY } from '../bkt.defaults';
import { baseInput, masteryFor } from '../../test/bkt.fixtures';

describe('BKT Question Selector', () => {
  const defaultMastery: Record<string, number> = {
    Addition: 0.5,
    Subtraction: 0.4,
    Multiplication: 0.1,
    Division: 0.2,
  };

  const noFailures: Record<string, number> = {
    Addition: 0, Subtraction: 0, Multiplication: 0, Division: 0,
  };

  describe('selectChallenge', () => {
    it('keeps every primary-math skill live', () => {
      expect(ACTIVE_SKILL_NAMES).toEqual(['Addition', 'Subtraction', 'Multiplication', 'Division']);
    });

    it.each([[1, 30], [2, 45], [3, 60]] as const)(
      'assigns difficulty %s a %s second answer window',
      (difficulty, seconds) => {
        const challenge = selectChallenge(baseInput({
          forceSkill: 'Addition',
          mastery: masteryFor(difficulty),
        }));

        expect(challenge.difficulty).toBe(difficulty);
        expect(challenge.timeLimit).toBe(seconds);
      }
    );

    it.each(['SMART_BUY', 'CHALLENGE_CARD', 'JAIL_ESCAPE', 'MATH_DUEL'] as const)(
      'uses the shared difficulty windows in %s',
      (context) => {
        for (const requestedDifficulty of [1, 2, 3] as const) {
          const challenge = selectChallenge(baseInput({
            forceSkill: 'Addition', context, mastery: masteryFor(requestedDifficulty),
          }));
          expect(challenge.timeLimit).toBe(({ 1: 30, 2: 45, 3: 60 })[challenge.difficulty]);
        }
      },
    );

    it('should return a valid MathChallenge for CHALLENGE_CARD context', () => {
      const challenge = selectChallenge({
        masteryStates: defaultMastery,
        context: 'CHALLENGE_CARD',
        consecutiveFailures: noFailures,
      });

      expect(challenge.id).toBeTruthy();
      expect(challenge.text).toBeTruthy();
      expect(challenge.options.length).toBe(4);
      expect(challenge.correctIndex).toBeGreaterThanOrEqual(0);
      expect(challenge.correctIndex).toBeLessThan(4);
      expect(challenge.context).toBe('CHALLENGE_CARD');
      expect(challenge.timeLimit).toBe(30);
    });

    it.each(['SMART_BUY', 'CHALLENGE_CARD', 'JAIL_ESCAPE', 'MATH_DUEL'] as const)(
      'uses a vertical four-option fill-in question for %s',
      (context) => {
        const challenge = selectChallenge({
          masteryStates: defaultMastery,
          context,
          consecutiveFailures: noFailures,
        });

        expect(['Addition', 'Subtraction', 'Multiplication', 'Division']).toContain(challenge.skillName);
        expect(['column', 'long_division']).toContain(challenge.questionData.type);
        expect(challenge.questionData.type).not.toBe('mcq');
        expect(challenge.options).toHaveLength(4);
        expect(new Set(challenge.options).size).toBe(4);
      }
    );

    it('should reduce difficulty for JAIL_ESCAPE', () => {
      const highMastery: Record<string, number> = {};
      for (const s of SKILL_NAMES) highMastery[s] = 0.8;

      const challenge = selectChallenge({
        masteryStates: highMastery,
        context: 'JAIL_ESCAPE',
        consecutiveFailures: noFailures,
      });

      expect(challenge.difficulty).toBeLessThanOrEqual(2);
    });

    it('uses the easy-question time limit for solo questions', () => {
      const easyMastery: Record<string, number> = {};
      for (const s of SKILL_NAMES) easyMastery[s] = 0.1;

      const challenge = selectChallenge({
        masteryStates: easyMastery,
        context: 'CHALLENGE_CARD',
        consecutiveFailures: noFailures,
      });

      expect(challenge.difficulty).toBe(1);
      expect(challenge.timeLimit).toBe(30);
    });
  });

  describe('getAdjustedParams', () => {
    it('reads the single parameter table in bkt.defaults', () => {
      for (const difficulty of [1, 2, 3] as const) {
        expect(getAdjustedParams(difficulty)).toEqual(BKT_PARAMS_BY_DIFFICULTY[difficulty]);
      }
    });

    it('changes guess and slip by tier, with one learning rate for all', () => {
      const [easy, medium, hard] = [1, 2, 3].map((d) => getAdjustedParams(d as 1 | 2 | 3));

      // The frozen study values (plan #7).
      expect(easy).toEqual({ pT: 0.10, pG: 0.30, pS: 0.05 });
      expect(medium).toEqual({ pT: 0.10, pG: 0.25, pS: 0.10 });
      expect(hard).toEqual({ pT: 0.10, pG: 0.20, pS: 0.10 });
    });
  });

  it('issues unassisted questions even for a cold-start player after failures', () => {
    const challenge = selectChallenge({
      masteryStates: { Addition: 0.1 },
      context: 'CHALLENGE_CARD',
      consecutiveFailures: { Addition: 3 },
      forceSkill: 'Addition',
    });
    expect(challenge).not.toHaveProperty('hintLevel');
    expect(challenge).not.toHaveProperty('hintContent');
  });
});
