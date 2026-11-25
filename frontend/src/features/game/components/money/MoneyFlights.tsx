import { useEffect, useRef } from 'react';
import type { Player, TurnPhase } from '../../types/game.types';
import { besideOf, centreOf, flyMoney, floatTag, MONEY_FLIGHT, showBank, type MoneyPoint } from './moneyFlight';

export const BANK = 'bank';

export interface MoneyTransfer {
  from: string;
  to: string;
  amount: number;
}

/**
 * Who paid whom, from two sets of balances. Money that left one player and
 * reached another flew between them; whatever is left over came from, or went
 * to, the bank (a purchase, tax, the GO salary, a reward, the landlord bonus).
 */
export function moneyTransfers(
  before: ReadonlyArray<Pick<Player, 'id' | 'money'>>,
  after: ReadonlyArray<Pick<Player, 'id' | 'money'>>,
): MoneyTransfer[] {
  const was = new Map(before.map((player) => [player.id, player.money]));
  const payers: Array<{ id: string; left: number }> = [];
  const payees: Array<{ id: string; left: number }> = [];
  for (const player of after) {
    const previous = was.get(player.id);
    if (previous === undefined || previous === player.money) continue;
    const change = player.money - previous;
    (change < 0 ? payers : payees).push({ id: player.id, left: Math.abs(change) });
  }
  payers.sort((a, b) => b.left - a.left);
  payees.sort((a, b) => b.left - a.left);
  const transfers: MoneyTransfer[] = [];
  for (const payer of payers) {
    for (const payee of payees) {
      if (payer.left === 0) break;
      const amount = Math.min(payer.left, payee.left);
      if (amount === 0) continue;
      transfers.push({ from: payer.id, to: payee.id, amount });
      payer.left -= amount;
      payee.left -= amount;
    }
  }
  for (const payer of payers) if (payer.left > 0) transfers.push({ from: payer.id, to: BANK, amount: payer.left });
  for (const payee of payees) if (payee.left > 0) transfers.push({ from: BANK, to: payee.id, amount: payee.left });
  return transfers;
}

/** A player's balance on screen. */
function balanceElement(playerId: string): Element | null {
  return document.querySelector(`[data-money-for="${CSS.escape(playerId)}"]`);
}

function balanceOf(playerId: string): MoneyPoint | null {
  return centreOf(balanceElement(playerId));
}

/** The bank sits in the middle of the open table, clear of the players' list. */
function bankPoint(): MoneyPoint {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const side = document.querySelector('.hud-left')?.getBoundingClientRect();
  const besidePanel = side && side.height > height * 0.45 && side.right < width * 0.5;
  return { x: besidePanel ? (side.right + width) / 2 : width / 2, y: height * 0.44 };
}

/**
 * Watches the table's balances and flies the money for every change. A Math
 * Duel's rent is shown flying on the duel card itself, so it is not flown twice.
 */
export function MoneyFlights({ gameId, players, turnPhase, onCoin }: {
  gameId: string;
  players: Player[];
  turnPhase: TurnPhase;
  onCoin?: () => void;
}) {
  const previous = useRef<{ gameId: string; players: Array<Pick<Player, 'id' | 'money'>> } | null>(null);
  // The phase of the last render, read before the effect below updates it.
  const phaseBefore = useRef(turnPhase);
  const coin = useRef(onCoin);
  coin.current = onCoin;
  const balances = players.map((player) => `${player.id}:${player.money}`).join('|');

  useEffect(() => {
    const now = { gameId, players: players.map(({ id, money }) => ({ id, money })) };
    const before = previous.current;
    previous.current = now;
    if (!before || before.gameId !== gameId) return;
    // The duel card shows its own rent flying between the two pieces.
    if (phaseBefore.current === 'MATH_DUEL') return;
    let lastClink = 0;
    const clink = () => {
      const at = performance.now();
      if (at - lastClink < 55) return;
      lastClink = at;
      coin.current?.();
    };
    moneyTransfers(before.players, now.players).forEach((transfer, index) => {
      const from = transfer.from === BANK ? bankPoint() : balanceOf(transfer.from);
      const to = transfer.to === BANK ? bankPoint() : balanceOf(transfer.to);
      if (!from || !to) return;
      const delay = index * 180;
      if (transfer.from === BANK) showBank(from, MONEY_FLIGHT.flyMs + delay);
      if (transfer.to === BANK) showBank(to, MONEY_FLIGHT.flyMs + delay + 300);
      const payerTag = transfer.from === BANK ? null : besideOf(balanceElement(transfer.from));
      const payeeTag = transfer.to === BANK ? null : besideOf(balanceElement(transfer.to));
      if (payerTag) floatTag(payerTag, -transfer.amount, { delay });
      flyMoney(from, to, transfer.amount, { delay, onLand: clink });
      if (payeeTag) floatTag(payeeTag, transfer.amount, { delay: delay + MONEY_FLIGHT.flyMs * 0.85 });
    });
    // Balances alone decide this; players and phase are read from the same render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId, balances]);
  useEffect(() => { phaseBefore.current = turnPhase; }, [turnPhase]);

  return null;
}
