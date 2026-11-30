import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PlayerPanel } from './PlayerPanel';
import type { Player } from '../types/game.types';

const seat = (id: string, name: string, totalCorrect: number, totalQuestions: number) => ({
  id, playerId: id, name, money: 700, color: '#6366f1', tokenType: 'car', properties: [],
  streak: 0, totalCorrect, totalQuestions, isBot: false,
}) as unknown as Player;

describe('PlayerPanel', () => {
  it('warns that the clock cap has started the final round', () => {
    render(<PlayerPanel players={[]} currentPlayerIndex={0} myPlayerId="p1" round={6} maxRounds={12} isFinalRound />);
    expect(screen.getByRole('status')).toHaveTextContent(/final round/i);
  });

  it('shows no final-round warning before the clock cap', () => {
    render(<PlayerPanel players={[]} currentPlayerIndex={0} myPlayerId="p1" round={6} maxRounds={12} />);
    expect(screen.queryByText(/final round/i)).not.toBeInTheDocument();
  });

  it('shows a learner their own correct answers and no one else has theirs shown', () => {
    render(<PlayerPanel players={[seat('p1', 'Aina', 3, 5), seat('p2', 'Ben', 1, 4)]}
      currentPlayerIndex={0} myPlayerId="p1" round={2} maxRounds={12} />);

    expect(screen.getByTitle('Your right answers')).toHaveTextContent('3/5 right');
    expect(screen.queryByText(/1\/4/)).not.toBeInTheDocument();
    expect(screen.getAllByTitle('Properties owned')).toHaveLength(2);
  });
});
