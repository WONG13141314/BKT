import { firstPlacementLevel, nextPlacementLevel, placementBelief, type PlacementAnswer } from '../placement';
import type { Level } from '../ladder';

/** Three placement answers from a pupil who can do every level up to `highest` and none above. */
function place(highest: number): { asked: Level[]; placed: Level } {
  const answers: PlacementAnswer[] = [];
  let level = firstPlacementLevel();
  for (let i = 0; i < 3; i++) {
    answers.push({ level, isCorrect: level <= highest });
    level = nextPlacementLevel(answers, 2 - i);
  }
  return { asked: answers.map((a) => a.level), placed: level };
}

describe('placement', () => {
  it('starts the search in the middle of the ladder', () => {
    expect(firstPlacementLevel()).toBe(3);
  });

  it('finds every level in three answers when the answers are reliable', () => {
    expect([0, 1, 2, 3, 4, 5].map((h) => place(h).placed)).toEqual([1, 1, 2, 3, 4, 5]);
    expect(place(4).asked).toEqual([3, 4, 5]);
    expect(place(2).asked).toEqual([3, 1, 2]);
  });

  it('keeps every answer in the belief, so one lucky guess does not decide alone', () => {
    const belief = placementBelief([{ level: 3, isCorrect: true }]);
    expect(belief.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    // A right answer at level 3 makes 3 to 5 likelier than 0 to 2, but not certain.
    expect(belief[3] + belief[4] + belief[5]).toBeGreaterThan(0.7);
    expect(belief[0] + belief[1] + belief[2]).toBeGreaterThan(0.05);
  });
});
