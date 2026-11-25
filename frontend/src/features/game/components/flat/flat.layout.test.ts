import { describe, expect, it } from 'vitest';
import { BOARD_EDGE, TILE_GAP, tilePlacement } from '../tabletop/board.layout';
import { hudInsets } from '../tabletop/useViewportPreferences';
import { flatFrame, landingCard } from './flat.layout';

const screens = [
  { name: 'laptop', width: 1280, height: 760 },
  { name: 'laptop 1366', width: 1366, height: 768 },
  { name: 'tablet', width: 1024, height: 768 },
  { name: 'phone', width: 390, height: 844 },
  { name: 'phone landscape', width: 844, height: 390 },
];

describe('flat board layout', () => {
  it('fills the space beside the panels, at least as large as the 3D camera framing', () => {
    for (const { width, height } of screens) {
      const frame = flatFrame(width, height);
      expect(frame.left).toBeGreaterThanOrEqual(0);
      expect(frame.left + frame.size).toBeLessThanOrEqual(width);
      expect(frame.top + frame.size).toBeLessThanOrEqual(height);
      expect(frame.unit).toBeCloseTo(frame.size / BOARD_EDGE);
      const insets = hudInsets(width, height);
      const framed = Math.min(width - insets.left - insets.right, height - insets.top - insets.bottom);
      expect(frame.size).toBeGreaterThanOrEqual(framed * 0.97);
    }
  });

  it('keeps clear of the turn banner and the players panel on a laptop', () => {
    const frame = flatFrame(1280, 760);
    // Measured: the banner ends at y 70, the players panel at x 276, the deed starts at x 964.
    expect(frame.top).toBeGreaterThan(70);
    expect(frame.left).toBeGreaterThan(276);
    expect(frame.left + frame.size).toBeLessThan(964);
    expect(frame.size).toBeGreaterThan(560);
  });

  it('leaves the bottom row of the board clear of the action buttons', () => {
    // Measured: one row of buttons with its countdown line starts 113 px above
    // the bottom edge on a laptop; the buttons start 90 px above it on a tablet.
    for (const [width, height, dock] of [[1366, 700, 113], [1280, 760, 113], [1024, 768, 90]]) {
      const frame = flatFrame(width, height);
      expect(frame.top + frame.size).toBeLessThanOrEqual(height - dock);
    }
  });

  it('sits at the top of the spare height on an upright phone', () => {
    const frame = flatFrame(390, 844);
    // As wide as the screen allows, and clear of the deed sheet (from y 455).
    expect(frame.size).toBe(374);
    expect(frame.top).toBeLessThan(130);
    expect(frame.top + frame.size / 2).toBeLessThan(455 - 120);
  });

  it('brings a landed space up large where the 3D camera frames a landing', () => {
    for (const { width, height } of screens) {
      const frame = flatFrame(width, height);
      const card = landingCard(frame, width, height, 3);
      // Over the middle of the board from side to side, wherever the board sits.
      expect(card.open.startsWith(`translate(${frame.left + frame.size / 2}px, `)).toBe(true);
      // On a laptop, over the middle of the board from top to bottom as well.
      if (width >= 1100) expect(card.open).toBe(`translate(${frame.left + frame.size / 2}px, ${frame.top + frame.size / 2}px)`);
      expect(card.unit).toBeGreaterThanOrEqual(frame.unit);
    }
    const laptop = flatFrame(1280, 760);
    expect(landingCard(laptop, 1280, 760, 3).unit / laptop.unit).toBeGreaterThan(1.8);
  });

  it('keeps the close-up above the deed sheet on tablets and phones', () => {
    for (const [width, height] of [[1024, 768], [820, 1180], [390, 844]]) {
      const frame = flatFrame(width, height);
      const card = landingCard(frame, width, height, 6);
      const centreY = Number(/, ([\d.]+)px\)/.exec(card.open)![1]);
      // Measured: the sheet starts at about 56% of the screen height.
      expect(centreY + card.height / 2).toBeLessThanOrEqual(height * 0.56);
      expect(centreY - card.height / 2).toBeGreaterThanOrEqual(110);
      // Still a close-up: never smaller than the space is on the board.
      expect(card.unit).toBeGreaterThanOrEqual(frame.unit);
    }
  });

  it('shows the close-up upright, at the size of the space it stands for', () => {
    const frame = flatFrame(1280, 760);
    const card = landingCard(frame, 1280, 760, 7);
    const place = tilePlacement(7);
    expect(card.width / card.height).toBeCloseTo((place.width - TILE_GAP) / (place.depth - TILE_GAP));
    // It grows slightly into place where it is shown, without travelling.
    expect(card.closed).toBe(card.open + ' scale(0.9)');
  });
});
