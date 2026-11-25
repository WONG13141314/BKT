import { describe, expect, it } from 'vitest';
import { buildThrowPlan } from './dice.throw';
import { throwDurationMs, throwRecording, throwSeed } from './dice.plan';

describe('dice timing for the flat board', () => {
  it('picks the same recording, and so the same duration, as the 3D dice', () => {
    for (let rollId = 1; rollId <= 40; rollId++) {
      const values = [(rollId % 6) + 1, ((rollId * 5) % 6) + 1];
      const seed = throwSeed(rollId, values);
      expect(throwRecording(seed)).toBe(buildThrowPlan(rollId, seed, values).recording);
      expect(throwDurationMs(throwRecording(seed))).toBeGreaterThan(1000);
    }
  });
});
