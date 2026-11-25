import { describe, expect, it } from 'vitest';
import { BANK, moneyTransfers } from './MoneyFlights';

const seats = (...money: number[]) => money.map((value, index) => ({ id: `p${index}`, money: value }));

describe('who paid whom', () => {
  it('flies rent from the visitor to the owner', () => {
    expect(moneyTransfers(seats(500, 500), seats(440, 560))).toEqual([{ from: 'p0', to: 'p1', amount: 60 }]);
  });

  it('flies a purchase to the bank and the GO salary from it', () => {
    expect(moneyTransfers(seats(500, 500), seats(300, 500))).toEqual([{ from: 'p0', to: BANK, amount: 200 }]);
    expect(moneyTransfers(seats(500, 500), seats(500, 600))).toEqual([{ from: BANK, to: 'p1', amount: 100 }]);
  });

  it('flies a birthday collection from every player to the one collecting', () => {
    expect(moneyTransfers(seats(500, 500, 500), seats(560, 470, 470))).toEqual([
      { from: 'p1', to: 'p0', amount: 30 },
      { from: 'p2', to: 'p0', amount: 30 },
    ]);
  });

  it('flies the rent between players and a landlord bonus from the bank', () => {
    expect(moneyTransfers(seats(500, 500), seats(440, 575))).toEqual([
      { from: 'p0', to: 'p1', amount: 60 },
      { from: BANK, to: 'p1', amount: 15 },
    ]);
  });

  it('flies nothing when no balance changed', () => {
    expect(moneyTransfers(seats(500, 500), seats(500, 500))).toEqual([]);
  });
});
