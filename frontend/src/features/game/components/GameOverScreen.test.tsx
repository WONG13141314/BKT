import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GameOverScreen } from './GameOverScreen';

describe('GameOverScreen', () => {
  it('shows final scores and the private four-skill report immediately', () => {
    render(<GameOverScreen scores={[{
      playerId: 'p1', playerName: 'Aina', color: '#ef3e4d', isBot: false,
      cash: 300, propertyValue: 200, levelUpValue: 0, netWorth: 500,
      totalCorrect: 4, totalQuestions: 6, rank: 1,
    }]} masteryReport={{
      playerId: 'p1', playerName: 'Aina', overallAccuracy: 2 / 3,
      bestSkill: 'Addition', weakestSkill: 'Division',
      skills: ['Addition', 'Subtraction', 'Multiplication', 'Division'].map((skillName, index) => ({
        skillName: skillName as 'Addition' | 'Subtraction' | 'Multiplication' | 'Division',
        mastery: 0.35 + index * 0.1, totalAttempts: index + 1, isMastered: false,
      })),
    }} />);
    expect(screen.getByRole('heading', { name: /game over/i })).toBeVisible();
    expect(screen.getByRole('heading', { name: /my learning report/i })).toBeVisible();
    // Stars and words for each skill, not a raw percentage a child reads as a mark.
    expect(screen.getAllByRole('img', { name: /of 3 stars/ })).toHaveLength(4);
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
    expect(screen.getByText('7 of 10')).toBeVisible();
  });

  it('says no questions came up instead of 0%, and gives a study pupil a Next button', () => {
    render(<GameOverScreen scores={[]} exitLabel="Next" onExit={() => {}} masteryReport={{
      playerId: 'p1', playerName: 'Aina', overallAccuracy: 0, totalCorrect: 0, totalQuestions: 0,
      bestSkill: 'Addition', weakestSkill: 'Division',
      skills: [{ skillName: 'Addition', mastery: 0.11, totalAttempts: 0, isMastered: false }],
    }} />);
    expect(screen.getByText('No questions came up for you this game.')).toBeVisible();
    expect(screen.getByText('Not asked this game')).toBeVisible();
    expect(screen.getByRole('button', { name: /next/i })).toBeVisible();
    expect(screen.queryByRole('button', { name: /exit/i })).not.toBeInTheDocument();
  });

  it('names every player who shares first place instead of a single winner', () => {
    const score = (playerId: string, playerName: string, netWorth: number, rank: number) => ({
      playerId, playerName, color: '#ef3e4d', isBot: false, cash: netWorth, propertyValue: 0,
      levelUpValue: 0, netWorth, totalCorrect: 2, totalQuestions: 4, rank,
    });
    render(<GameOverScreen scores={[score('p1', 'Aina', 900, 1), score('p2', 'Ben', 900, 1), score('p3', 'Chen', 400, 3)]} />);

    expect(screen.getByRole('heading', { name: 'Aina & Ben tie!' })).toBeVisible();
    expect(screen.queryByText(/Wins!/)).not.toBeInTheDocument();
  });
});
