import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { MasteryReport } from '../types/game.types';
import { LearningReport } from './LearningReport';

function report(skills: MasteryReport['skills']): MasteryReport {
  return {
    playerId: 'p1', playerName: 'Aina', skills,
    bestSkill: 'Addition', weakestSkill: 'Division', overallAccuracy: 0.7,
  } as MasteryReport;
}

describe('LearningReport', () => {
  it('shows each skill\'s digit level on the ladder', () => {
    render(<LearningReport report={report([
      { skillName: 'Addition', mastery: 0.96, totalAttempts: 4, isMastered: true, level: 4 },
      { skillName: 'Division', mastery: 0.2, totalAttempts: 2, isMastered: false, level: 1 },
    ])} />);

    expect(screen.getByText('Level 4 of 5 · 4-digit numbers')).toBeInTheDocument();
    expect(screen.getByText('Level 1 of 5 · 1-digit numbers')).toBeInTheDocument();
  });

  it('shows no level line for a player on the original three tiers', () => {
    render(<LearningReport report={report([
      { skillName: 'Addition', mastery: 0.6, totalAttempts: 3, isMastered: false },
    ])} />);

    expect(screen.queryByText(/Level \d of 5/)).not.toBeInTheDocument();
    expect(screen.getByText('Getting better')).toBeInTheDocument();
  });
});
