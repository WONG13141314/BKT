import { describe, expect, it } from 'vitest';
import {
  BOARD_HALF, CENTRE_SIZE, forwardSteps, isOneSpace, nearestAngle, outwardAzimuth, spacesAhead, TILE_COUNT, pieceFacing, tilePlacement, tokenSpot,
} from './board.layout';
import { overviewShot, shotPosition, springStep, travelShot, type CameraViewport } from './camera';

const desktop: CameraViewport = { width: 1440, height: 900, fov: 38, insets: { top: 84, right: 340, bottom: 104, left: 340 } };
const phone: CameraViewport = { width: 375, height: 812, fov: 38, insets: { top: 150, right: 8, bottom: 170, left: 8 } };

/** The classic printed board as a 6 × 6 grid: Mula bottom right, play running clockwise. */
function getGridPosition(index: number): { gridRow: number; gridColumn: number } {
  if (index <= 5) return { gridRow: 6, gridColumn: 6 - index };
  if (index <= 9) return { gridRow: 5 - (index - 6), gridColumn: 1 };
  if (index <= 15) return { gridRow: 1, gridColumn: index - 9 };
  return { gridRow: index - 14, gridColumn: 6 };
}

describe('3D board layout', () => {
  it('places every space where the classic printed board has it', () => {
    for (let index = 0; index < TILE_COUNT; index++) {
      const { gridRow, gridColumn } = getGridPosition(index);
      const { x, z } = tilePlacement(index);
      // Columns run left to right and rows top to bottom on both boards.
      for (let other = 0; other < TILE_COUNT; other++) {
        const second = getGridPosition(other);
        const place = tilePlacement(other);
        const sign = (value: number) => Math.abs(value) < 1e-9 ? 0 : Math.sign(value);
        expect(sign(place.x - x)).toBe(Math.sign(second.gridColumn - gridColumn));
        expect(sign(place.z - z)).toBe(Math.sign(second.gridRow - gridRow));
      }
    }
  });

  it('keeps the classic proportions: the open centre is most of the board', () => {
    expect(CENTRE_SIZE / (BOARD_HALF * 2)).toBeGreaterThan(0.6);
  });

  it('keeps every waiting piece on its own space', () => {
    for (let index = 0; index < TILE_COUNT; index++) {
      const tile = tilePlacement(index);
      for (let count = 1; count <= 4; count++) {
        for (let slot = 0; slot < count; slot++) {
          const [x, z] = tokenSpot(index, slot, count);
          expect(Math.abs(x - tile.x)).toBeLessThan(Math.max(tile.width, tile.depth) / 2 - 0.25);
          expect(Math.abs(z - tile.z)).toBeLessThan(Math.max(tile.width, tile.depth) / 2 - 0.25);
        }
      }
    }
  });

  it('points outwards square to each side and diagonally at corners', () => {
    expect(outwardAzimuth(tilePlacement(2).x, tilePlacement(2).z)).toBeCloseTo(0, 1);
    expect(outwardAzimuth(tilePlacement(7).x, tilePlacement(7).z)).toBeCloseTo(-Math.PI / 2, 1);
    expect(outwardAzimuth(tilePlacement(5).x, tilePlacement(5).z)).toBeCloseTo(-Math.PI / 4, 5);
  });

  it('keeps a piece facing still along a side and turns only a quarter at corners', () => {
    let yaw = pieceFacing(0);
    for (let index = 1; index <= TILE_COUNT; index++) {
      const next = nearestAngle(pieceFacing(index), yaw);
      // Never a full spin: at most a quarter turn, and only onto a new side.
      expect(Math.abs(next - yaw)).toBeCloseTo(index % 5 === 0 ? Math.PI / 2 : 0, 6);
      yaw = next;
    }
    // Bottom-row pieces face towards -x (turned slightly outwards).
    expect(Math.cos(pieceFacing(2))).toBeLessThan(-0.9);
  });

  it('turns the camera direction smoothly along the whole loop', () => {
    let previous = outwardAzimuth(tilePlacement(0).x, tilePlacement(0).z);
    for (let index = 0; index < TILE_COUNT; index++) {
      const from = tilePlacement(index);
      const to = tilePlacement(index + 1);
      for (let t = 0; t <= 1; t += 0.05) {
        const azimuth = nearestAngle(outwardAzimuth(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t), previous);
        expect(Math.abs(azimuth - previous)).toBeLessThan(0.35);
        previous = azimuth;
      }
    }
  });

  it('counts forward spaces with wrapping', () => {
    expect(forwardSteps(18, 3)).toBe(5);
    expect(spacesAhead(18, 3, 3)).toEqual([19, 0, 1]);
    expect(spacesAhead(18, 19, 3)).toEqual([19]);
  });

  it('walks a short way back ("Undur!") one space at a time', () => {
    expect(spacesAhead(1, 19, 3)).toEqual([0, 19]);
    expect(isOneSpace(0, 19)).toBe(true);
    expect(isOneSpace(4, 5)).toBe(true);
    expect(isOneSpace(4, 6)).toBe(false);
  });
});

describe('automatic camera framing', () => {
  it('fits the whole board for the overview on desktop and phone', () => {
    for (const viewport of [desktop, phone]) {
      const shot = overviewShot(0, viewport);
      expect(shotPosition(shot).y).toBeGreaterThan(8);
      expect(shot.distance).toBeLessThan(80);
    }
  });

  it('travels closer than the overview, outside the moving side and above the table', () => {
    const tile = tilePlacement(2);
    const follow = travelShot(tile, [3, 4, 5], 5, desktop, 'follow');
    const landing = travelShot(tile, [], 2, desktop, 'landing');
    expect(follow.distance).toBeLessThan(overviewShot(0, desktop).distance);
    expect(landing.distance).toBeLessThanOrEqual(follow.distance);
    const position = shotPosition(follow);
    expect(position.y).toBeGreaterThan(2);
    expect(position.z).toBeGreaterThan(BOARD_HALF);
  });

  it('springs settle on their goal without overshooting', () => {
    let value = 0;
    let velocity = 0;
    let highest = 0;
    for (let frame = 0; frame < 240; frame++) {
      [value, velocity] = springStep(value, velocity, 1, 6, 1 / 60);
      highest = Math.max(highest, value);
    }
    expect(value).toBeCloseTo(1, 3);
    expect(highest).toBeLessThanOrEqual(1 + 1e-9);
  });
});
