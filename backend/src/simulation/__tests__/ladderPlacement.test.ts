// The placement rules the ladder simulation compares (simulation/ladderStudy.ts).
// The game uses only the Bayesian rule; these tests pin the rejected ones.
import { firstLevel, nextLevel, type PlacementRule } from '../ladderStudy';
import type { PlacementAnswer } from '../../bkt/placement';
import type { Level } from '../../bkt/ladder';

function place(highest: number, rule: PlacementRule): Level {
  const answers: PlacementAnswer[] = [];
  let level = firstLevel(rule);
  for (let i = 0; i < 3; i++) {
    answers.push({ level, isCorrect: level <= highest });
    level = nextLevel(answers, 2 - i, rule);
  }
  return level;
}

describe('ladder simulation placement rules', () => {
  it('uses the game rule for "bayes"', () => {
    expect([0, 1, 2, 3, 4, 5].map((h) => place(h, 'bayes'))).toEqual([1, 1, 2, 3, 4, 5]);
  });

  it('shows why the one-step staircase was rejected: from level 2 it never ends on level 4', () => {
    expect(firstLevel('staircase')).toBe(2);
    const ends = new Set([0, 1, 2, 3, 4, 5].map((h) => place(h, 'staircase')));
    expect(ends.has(4)).toBe(false);
  });

  it('places one level higher with the bayes-next variant', () => {
    expect(place(0, 'bayes-next')).toBe(1);
    expect(place(3, 'bayes-next')).toBe(4);
    expect(place(5, 'bayes-next')).toBe(5);
  });
});
