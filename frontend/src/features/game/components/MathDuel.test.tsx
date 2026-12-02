import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MathDuel } from './MathDuel';
import type { Player, PublicDuelState } from '../types/game.types';

const seat = (id: string, name: string): Player => ({
  id, playerId: `u-${id}`, name, position: 0, money: 700, color: '#6366f1', tokenType: 'top_hat',
  properties: [], isInJail: false, jailTurns: 0, isBankrupt: false, streak: 0, totalCorrect: 0,
  totalQuestions: 0, hasLevelUpToken: false, hasRentShield: false, hasDiscountToken: false, isBot: id === 'p2',
});
const players = [seat('p1', 'Aina'), seat('p2', 'Bot Ali')];

function duel(extra: Partial<PublicDuelState> = {}): PublicDuelState {
  return {
    id: 'd1', tileIndex: 3, tileName: 'Tambah Nook', rentAmount: 100,
    challenger: { playerId: 'p1', hasAnswered: false, isCorrect: null },
    owner: { playerId: 'p2', hasAnswered: false, isCorrect: null },
    resolution: null,
    ...extra,
  };
}

describe('MathDuel', () => {
  it('Speed Duel: shows the coins this answer can still win above the question', () => {
    render(<MathDuel duel={duel({ speed: { challengerUsualMs: 12_000, ownerUsualMs: 12_000 } })} players={players}
      myPlayerId="u-p1" isMyTurnToAnswer questionSlot={<p>question</p>}
      myQuestion={{ timeLimit: 30, expiresAt: Date.now() + 30_000 }} />);
    expect(screen.getByRole('status', { name: 'Speed coins: RM30' })).toBeInTheDocument();
    expect(screen.getByText(/right and quick wins speed coins/i)).toBeVisible();
  });

  it('a classic (study) duel shows no coins', () => {
    render(<MathDuel duel={duel()} players={players} myPlayerId="u-p1" isMyTurnToAnswer
      questionSlot={<p>question</p>} myQuestion={{ timeLimit: 30, expiresAt: Date.now() + 30_000 }} />);
    expect(screen.queryByRole('status', { name: /speed coins/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/speed coins/i)).not.toBeInTheDocument();
  });

  it('Speed Duel result: says who beat their usual time, and each side\'s coins', () => {
    render(<MathDuel players={players} myPlayerId="u-p1" isMyTurnToAnswer={false} questionSlot={null}
      duel={duel({
        speed: { challengerUsualMs: 12_000, ownerUsualMs: 12_000 },
        challenger: { playerId: 'p1', hasAnswered: true, isCorrect: true },
        owner: { playerId: 'p2', hasAnswered: true, isCorrect: true },
        resolution: {
          outcome: 'CHALLENGER_WINS', rentPaid: 0, landlordBonus: 15, challengerCorrect: true, ownerCorrect: true,
          headline: '', decidedBySpeed: true,
          speed: { challenger: { ratio: 0.5, coins: 22 }, owner: { ratio: 0.9, coins: 17 } },
        },
      })} />);
    expect(screen.getByText('You win!')).toBeVisible();
    expect(screen.getByText('Both right. You were quicker.')).toBeVisible();
    expect(screen.getByText('No rent paid')).toBeVisible();
    // The money sits under each player, one chip per source; nothing for zero rent.
    expect(screen.getByLabelText('Speed coins +RM22')).toBeVisible();
    expect(screen.getByLabelText('Speed coins +RM17')).toBeVisible();
    expect(screen.getByLabelText('From the bank +RM15')).toBeVisible();
    expect(screen.queryByLabelText(/^Rent/)).not.toBeInTheDocument();
    expect(screen.queryByText(/from the bank for a right answer/)).not.toBeInTheDocument();
  });

  it('Speed Duel result: a rushed wrong answer is named as the reason for lost coins', () => {
    render(<MathDuel players={players} myPlayerId="u-p1" isMyTurnToAnswer={false} questionSlot={null}
      duel={duel({
        speed: { challengerUsualMs: 12_000, ownerUsualMs: 12_000 },
        challenger: { playerId: 'p1', hasAnswered: true, isCorrect: false },
        owner: { playerId: 'p2', hasAnswered: true, isCorrect: true },
        resolution: {
          outcome: 'OWNER_WINS', rentPaid: 100, landlordBonus: 15, challengerCorrect: false, ownerCorrect: true,
          headline: '', speed: { challenger: { ratio: 0.3, coins: -21 }, owner: { ratio: 1, coins: 15 } },
        },
      })} />);
    expect(screen.getByText('RM100 rent')).toBeVisible();
    expect(screen.getByText('You were too rushed: lost speed coins')).toBeVisible();
    expect(screen.getByLabelText('Rent −RM100')).toBeVisible();
    expect(screen.getByLabelText('Speed coins −RM21')).toBeVisible();
    expect(screen.getByLabelText('Rent +RM100')).toBeVisible();
    expect(screen.queryByText(/quicker/)).not.toBeInTheDocument();
    expect(screen.queryByText('No rent paid')).not.toBeInTheDocument();
  });

  it('a classic (study) result keeps its sentences and has no chips', () => {
    render(<MathDuel players={players} myPlayerId="u-p1" isMyTurnToAnswer={false} questionSlot={null}
      duel={duel({
        challenger: { playerId: 'p1', hasAnswered: true, isCorrect: true },
        owner: { playerId: 'p2', hasAnswered: true, isCorrect: true },
        resolution: { outcome: 'DRAW_BOTH', rentPaid: 50, landlordBonus: 15, challengerCorrect: true, ownerCorrect: true, headline: '' },
      })} />);
    expect(screen.getByText('Rent is halved: you pay RM50 instead of RM100 to Bot Ali.')).toBeVisible();
    expect(screen.getByText('Bot Ali gets +RM15 from the bank for a right answer.')).toBeVisible();
    expect(screen.queryByLabelText(/^(Rent|Speed coins|From the bank) /)).not.toBeInTheDocument();
  });
});
