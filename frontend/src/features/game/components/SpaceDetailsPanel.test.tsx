import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SpaceDetailsPanel } from './SpaceDetailsPanel';
import type { GameState } from '../types/game.types';

const deed = { index: 4, type: 'PROPERTY', name: 'Tolak Drive', colorGroup: 'orange', price: 120, baseRent: 50, leveledRent: 80, buildCost: 60 };

function buying(offerPrice: number, hasDiscountToken: boolean): GameState {
  return {
    turnPhase: 'BUY_DECISION', currentPlayerIndex: 0,
    players: [{ id: 'p1', hasDiscountToken }],
    tiles: Array.from({ length: 5 }, (_, index) => index === 4 ? deed : { ...deed, index, type: 'GO', name: 'Mula' }),
    properties: [{ tileIndex: 4, ownerId: null, isLeveledUp: false }],
    pendingTileEvent: { type: 'PROPERTY', tileIndex: 4, tileName: deed.name, propertyPrice: offerPrice },
  } as unknown as GameState;
}

describe('SpaceDetailsPanel purchase price', () => {
  it('shows the discount-card price the Buy button charges, not the 20% discount', () => {
    render(<SpaceDetailsPanel gameState={buying(96, true)} tileIndex={4} landed />);
    expect(screen.getByText('Price with −30% card')).toBeVisible();
    expect(screen.getByText('RM84')).toBeVisible();
    expect(screen.queryByText('RM96')).not.toBeInTheDocument();
  });

  it('labels an approved discount, and the listed price otherwise', () => {
    const { rerender } = render(<SpaceDetailsPanel gameState={buying(96, false)} tileIndex={4} landed />);
    expect(screen.getByText('Price with 20% off')).toBeVisible();
    expect(screen.getByText('RM96')).toBeVisible();
    rerender(<SpaceDetailsPanel gameState={buying(120, false)} tileIndex={4} landed />);
    expect(screen.getByText('Purchase price')).toBeVisible();
    expect(screen.getByText('RM120')).toBeVisible();
  });

  it('doubles the rent shown when the owner has every space of the colour, as the duel charges', () => {
    const owned = (tileIndex: number) => ({ tileIndex, ownerId: 'p2', isLeveledUp: false });
    const orange = { ...deed, index: 3, name: 'Tambah Nook' };
    const state = {
      ...buying(120, false), turnPhase: 'END_TURN', pendingTileEvent: null,
      players: [{ id: 'p1' }, { id: 'p2', name: 'Bot Ali' }],
      tiles: [...buying(120, false).tiles.slice(0, 3).map((tile) => ({ ...tile, colorGroup: null })), orange, deed],
      properties: [owned(3), owned(4)],
    } as unknown as GameState;
    render(<SpaceDetailsPanel gameState={state} tileIndex={4} landed />);
    expect(screen.getByText('×2 full set')).toBeVisible();
    expect(screen.getByText('RM100')).toBeVisible();
    expect(screen.getByText('RM160')).toBeVisible();
  });
});
