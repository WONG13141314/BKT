import type { GameState } from '../types/game.types';

/** Rent doubles when one player owns every space of a colour, as the server charges it. */
export const FULL_SET_RENT_MULTIPLIER = 2;

/** Whether `ownerId` owns every space in the colour group of `tileIndex`. */
export function ownsFullSet(state: Pick<GameState, 'tiles' | 'properties'>, ownerId: string | null | undefined, tileIndex: number): boolean {
  const colour = state.tiles[tileIndex]?.colorGroup;
  if (!ownerId || !colour) return false;
  const group = state.tiles.filter((tile) => tile.colorGroup === colour);
  return group.length > 0 && group.every((tile) =>
    state.properties.find((property) => property.tileIndex === tile.index)?.ownerId === ownerId);
}
