import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameState, Player } from '../types/game.types';
import { Board } from './Board';
import { BOARD_REVEAL_LIMIT_MS, DICE_ROLL_LIMIT_MS, DUEL_CLASH, JAIL_TRANSFER_HOLD_MS, TOKEN_STEP_MS } from './board.animation';

const dice = vi.hoisted(() => ({ onRollingChange: undefined as ((rolling: boolean) => void) | undefined, fail: false }));
const rendering = vi.hoisted(() => ({ support: 'hardware' as 'hardware' | 'software' | 'none', tokensDrawn: true }));
vi.mock('./BoardRendering', async (importOriginal) => ({
  ...await importOriginal<typeof import('./BoardRendering')>(),
  graphicsSupport: () => rendering.support,
}));
vi.mock('./flat/FlatDice', () => ({
  FlatDice: function MockFlatDice({ dice: flatDice }: { dice: { onRollingChange: (rolling: boolean) => void; onReady: () => void } }) {
    useEffect(() => { flatDice.onReady(); }, [flatDice]);
    dice.onRollingChange = flatDice.onRollingChange;
    return <div data-testid="flat-dice" />;
  },
}));
vi.mock('./tabletop/TabletopScene', () => ({
  TabletopScene: function MockScene({ players, dice: sceneDice, onReady }: {
    players: Player[];
    dice: { onRollingChange: (rolling: boolean) => void; onReady: () => void };
    onReady: () => void;
  }) {
    useEffect(() => { sceneDice.onReady(); }, [sceneDice]);
    useEffect(() => { if (rendering.tokensDrawn) onReady(); }, [onReady]);
    if (dice.fail) throw new Error('Scene failed to load');
    dice.onRollingChange = sceneDice.onRollingChange;
    return <>
      <div data-testid="dice" />
      <div data-testid="token-position">{players[0].position}</div>
      {players.map((player) => <div key={player.id} data-testid={`token-${player.id}`}>{player.position}</div>)}
    </>;
  },
}));

function makeState(position = 0, rollId = 0, turnPhase: GameState['turnPhase'] = 'ROLL_PHASE'): GameState {
  return {
    id: 'game-one', players: [{ id: 'player-one', name: 'Alex', position, money: 800 }],
    properties: [], tiles: Array.from({ length: 20 }, (_, index) => ({ index, type: 'GO', name: 'Go' })),
    diceValues: [2, 3], diceRollId: rollId, turnPhase,
  } as unknown as GameState;
}

async function mountBoard() {
  const callbacks = {
    onDiceRollingChange: vi.fn(), onMovementChange: vi.fn(),
    onMovementStep: vi.fn(), onMovementComplete: vi.fn(), onScenesReady: vi.fn(),
  };
  const props = { selectedTile: 0, onTileSelect: vi.fn(), ...callbacks };
  const view = render(<Board gameState={makeState()} {...props} />);
  await act(async () => { await Promise.resolve(); });
  if (rendering.support === 'hardware' && !dice.fail) expect(screen.getByTestId('dice')).toBeInTheDocument();
  return { ...view, callbacks, update: (state: GameState) => view.rerender(<Board gameState={state} {...props} />) };
}

function makeTableState(
  seats: { position: number; isInJail?: boolean }[],
  currentPlayerIndex: number,
  rollId: number,
  turnPhase: GameState['turnPhase'],
): GameState {
  return {
    ...makeState(0, rollId, turnPhase),
    currentPlayerIndex,
    players: seats.map((seat, index) => ({ id: `bot-${index}`, name: `Bot ${index}`, money: 800, isInJail: false, ...seat })),
    tiles: Array.from({ length: 20 }, (_, index) => ({ index, type: index === 5 ? 'JAIL' : index === 15 ? 'GO_TO_JAIL' : 'GO', name: 'Go' })),
  } as unknown as GameState;
}

describe('board playback ordering', () => {
  beforeEach(() => {
    vi.useFakeTimers(); dice.onRollingChange = undefined; dice.fail = false; rendering.support = 'hardware'; rendering.tokensDrawn = true;
    // The test DOM has no canvas drawing; the flat board just skips its artwork.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:,');
  });
  afterEach(() => { vi.useRealTimers(); });

  it('finishes the dice before walking and waits for the final token hop before acknowledging arrival', async () => {
    const { update, callbacks } = await mountBoard();
    update(makeState(2, 1, 'MOVING'));
    act(() => vi.advanceTimersByTime(500));
    expect(callbacks.onMovementStep).not.toHaveBeenCalled();
    expect(callbacks.onMovementComplete).not.toHaveBeenCalled();

    act(() => { dice.onRollingChange?.(false); });
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByTestId('token-position')).toHaveTextContent('1');
    act(() => vi.advanceTimersByTime(TOKEN_STEP_MS));
    expect(screen.getByTestId('token-position')).toHaveTextContent('2');
    expect(callbacks.onMovementComplete).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(TOKEN_STEP_MS));
    expect(callbacks.onMovementComplete).toHaveBeenCalledTimes(1);
    expect(callbacks.onDiceRollingChange.mock.calls).toEqual([[true], [false]]);
    expect(callbacks.onMovementChange.mock.calls).toEqual([[true], [false]]);

    update({ ...makeState(2, 1, 'MOVING'), players: [{ ...makeState(2).players[0], money: 700 }] });
    act(() => vi.advanceTimersByTime(1000));
    expect(callbacks.onMovementComplete).toHaveBeenCalledTimes(1);
  });

  it('lets the two pieces clash before reporting a move that lands in a Math Duel', async () => {
    const { update, callbacks } = await mountBoard();
    // Bot 1 owns space 2; bot 0 walks onto it.
    const table = (position: number, rollId: number, turnPhase: GameState['turnPhase']) => ({
      ...makeTableState([{ position }, { position: 7 }], 0, rollId, turnPhase),
      properties: [{ tileIndex: 2, ownerId: 'bot-1', isLeveledUp: false }],
    }) as GameState;
    update(table(0, 0, 'ROLL_PHASE'));
    act(() => vi.advanceTimersByTime(0));
    update(table(2, 1, 'MOVING'));
    act(() => { dice.onRollingChange?.(false); });
    act(() => vi.advanceTimersByTime(0));
    act(() => vi.advanceTimersByTime(TOKEN_STEP_MS * 2));

    // Arrived: the owner's piece jumps across to face the visitor, and the
    // server hears the move is over only once the clash has played, so the
    // duel's answer clock never starts during it.
    expect(screen.getByTestId('token-bot-1')).toHaveTextContent('2');
    expect(callbacks.onMovementComplete).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(DUEL_CLASH.totalMs - 1));
    expect(callbacks.onMovementComplete).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(callbacks.onMovementComplete).toHaveBeenCalledTimes(1);

    // Once the turn has moved on, the owner's piece goes home.
    update(table(2, 1, 'END_TURN'));
    expect(screen.getByTestId('token-bot-1')).toHaveTextContent('7');
  });

  it('walks an "Undur!" move back space by space, then clashes before the duel', async () => {
    const { update, callbacks } = await mountBoard();
    // Bot 0 rolled onto the card space 4 and drew "Undur!": back to bot 1's space 2.
    const table = (position: number, turnPhase: GameState['turnPhase'], cardMove = false) => ({
      ...makeTableState([{ position }, { position: 7 }], 0, 1, turnPhase),
      properties: [{ tileIndex: 2, ownerId: 'bot-1', isLeveledUp: false }],
      cardMove,
    }) as GameState;
    update(table(4, 'CARD_DRAW'));
    act(() => { dice.onRollingChange?.(false); });
    act(() => vi.advanceTimersByTime(TOKEN_STEP_MS * 6));
    callbacks.onMovementStep.mockClear();
    callbacks.onMovementComplete.mockClear();

    update(table(2, 'MOVING', true));
    act(() => vi.advanceTimersByTime(0));
    expect(callbacks.onMovementStep).toHaveBeenLastCalledWith(3, 'bot-0');
    act(() => vi.advanceTimersByTime(TOKEN_STEP_MS));
    expect(callbacks.onMovementStep).toHaveBeenLastCalledWith(2, 'bot-0');
    act(() => vi.advanceTimersByTime(TOKEN_STEP_MS));
    expect(screen.getByTestId('token-bot-1')).toHaveTextContent('2');
    expect(callbacks.onMovementComplete).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(DUEL_CLASH.totalMs));
    expect(callbacks.onMovementComplete).toHaveBeenCalledTimes(1);
  });

  it('bounds unavailable dice animation so an active turn can continue', async () => {
    const { update, callbacks } = await mountBoard();
    update(makeState(1, 1, 'MOVING'));
    act(() => vi.advanceTimersByTime(DICE_ROLL_LIMIT_MS - 1));
    expect(callbacks.onMovementStep).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    act(() => vi.advanceTimersByTime(0));
    expect(callbacks.onMovementStep).toHaveBeenCalledWith(1, 'player-one');
    act(() => vi.advanceTimersByTime(TOKEN_STEP_MS));
    expect(callbacks.onMovementComplete).toHaveBeenCalledTimes(1);
  });

  it('does not accelerate walking when a money or status broadcast arrives', async () => {
    const { update, callbacks } = await mountBoard();
    update(makeState(3, 1, 'MOVING'));
    act(() => { dice.onRollingChange?.(false); });
    act(() => vi.advanceTimersByTime(0));
    act(() => vi.advanceTimersByTime(100));
    update({ ...makeState(3, 1, 'MOVING'), players: [{ ...makeState(3).players[0], money: 900 }] });
    act(() => vi.advanceTimersByTime(0));
    expect(callbacks.onMovementStep).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(TOKEN_STEP_MS - 100));
    expect(callbacks.onMovementStep).toHaveBeenCalledTimes(2);
  });

  it('ignores a late completion from an older roll', async () => {
    const { update, callbacks } = await mountBoard();
    update(makeState(1, 1, 'MOVING'));
    const finishOlderRoll = dice.onRollingChange;
    update(makeState(2, 2, 'MOVING'));
    callbacks.onDiceRollingChange.mockClear();
    act(() => { finishOlderRoll?.(false); });
    act(() => vi.advanceTimersByTime(0));
    expect(callbacks.onDiceRollingChange).not.toHaveBeenCalled();
    expect(callbacks.onMovementStep).not.toHaveBeenCalled();
    act(() => { dice.onRollingChange?.(false); });
    act(() => vi.advanceTimersByTime(0));
    expect(callbacks.onMovementStep).toHaveBeenCalledTimes(1);
  });

  it('jumps a jailed token from Ke Penjara to Penjara instead of walking through Mula', async () => {
    const { update, callbacks } = await mountBoard();
    update(makeTableState([{ position: 15 }, { position: 2 }], 0, 0, 'END_TURN'));
    act(() => vi.advanceTimersByTime(TOKEN_STEP_MS * 2));
    callbacks.onMovementStep.mockClear();

    update(makeTableState([{ position: 5, isInJail: true }, { position: 2 }], 0, 0, 'END_TURN'));
    act(() => vi.advanceTimersByTime(JAIL_TRANSFER_HOLD_MS - 1));
    expect(screen.getByTestId('token-bot-0')).toHaveTextContent('15');
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByTestId('token-bot-0')).toHaveTextContent('5');
    expect(callbacks.onMovementStep).not.toHaveBeenCalled();
  });

  it('settles an earlier token when the next player rolls instead of pausing it mid-walk', async () => {
    const { update } = await mountBoard();
    update(makeTableState([{ position: 0 }, { position: 10 }], 0, 0, 'END_TURN'));
    act(() => vi.advanceTimersByTime(TOKEN_STEP_MS * 2));
    // Bot 0 is still walking 0 -> 4 when bot 1 rolls.
    update(makeTableState([{ position: 4 }, { position: 10 }], 0, 0, 'END_TURN'));
    act(() => vi.advanceTimersByTime(TOKEN_STEP_MS));
    expect(screen.getByTestId('token-bot-0')).not.toHaveTextContent('4');

    update(makeTableState([{ position: 4 }, { position: 13 }], 1, 1, 'MOVING'));
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByTestId('token-bot-0')).toHaveTextContent('4');
    // The roller waits for its dice before walking.
    expect(screen.getByTestId('token-bot-1')).toHaveTextContent('10');
  });

  it('reveals the 3D dice and tokens together once both scenes have drawn', async () => {
    const { container } = await mountBoard();
    expect(container.querySelector('.board-stage')).not.toHaveClass('board-stage--scenes-pending');
    expect(screen.queryByText('Setting up the board…')).not.toBeInTheDocument();
  });

  it('keeps the dice hidden while the token scene is still loading, up to the reveal limit', async () => {
    rendering.tokensDrawn = false;
    const { container, callbacks } = await mountBoard();
    expect(container.querySelector('.board-stage')).toHaveClass('board-stage--scenes-pending');
    // No loading card: the page keeps the whole table hidden until it is ready.
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(BOARD_REVEAL_LIMIT_MS - 1));
    expect(callbacks.onScenesReady).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(container.querySelector('.board-stage')).not.toHaveClass('board-stage--scenes-pending');
    expect(callbacks.onScenesReady).toHaveBeenCalledTimes(1);
  });

  it('reports ready once when both scenes draw', async () => {
    const { callbacks } = await mountBoard();
    expect(callbacks.onScenesReady).toHaveBeenCalledTimes(1);
  });

  it('allocates no idle movement polling timers', async () => {
    await mountBoard();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('plays on the flat board with 3D dice when the browser draws 3D only in software', async () => {
    rendering.support = 'software';
    const { container, update, callbacks } = await mountBoard();
    // Like the 3D table, the flat board is shown once it has drawn a frame.
    act(() => vi.advanceTimersByTime(16));
    expect(container.querySelector('.board-stage')).toHaveClass('board-stage--flat');
    expect(container.querySelector('.board-stage')).not.toHaveClass('board-stage--scenes-pending');
    expect(screen.queryByTestId('dice')).not.toBeInTheDocument();
    expect(screen.getByTestId('flat-dice')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Alex on space 0' })).toBeVisible();
    // The same pacing: the token waits for the dice, then walks.
    update(makeState(1, 1, 'MOVING'));
    act(() => vi.advanceTimersByTime(500));
    expect(callbacks.onMovementStep).not.toHaveBeenCalled();
    act(() => { dice.onRollingChange?.(false); });
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByRole('img', { name: 'Alex on space 1' })).toBeVisible();
    act(() => vi.advanceTimersByTime(TOKEN_STEP_MS));
    expect(callbacks.onMovementComplete).toHaveBeenCalledTimes(1);
  });

  it('keeps visible dice, pieces and paced turns when the browser has no 3D at all', async () => {
    rendering.support = 'none';
    const { update, callbacks } = await mountBoard();
    act(() => vi.advanceTimersByTime(16));
    expect(screen.getByLabelText('Dice showing 2 and 3')).toBeVisible();
    expect(screen.getByRole('img', { name: 'Alex on space 0' })).toBeVisible();
    expect(screen.queryByTestId('dice')).not.toBeInTheDocument();
    update(makeState(1, 1, 'MOVING'));
    expect(screen.getByLabelText('Dice showing 2 and 3')).toHaveClass('basic-dice--rolling');
    act(() => vi.advanceTimersByTime(DICE_ROLL_LIMIT_MS));
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByRole('img', { name: 'Alex on space 1' })).toBeVisible();
    act(() => vi.advanceTimersByTime(TOKEN_STEP_MS));
    expect(callbacks.onMovementComplete).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Dice showing 2 and 3')).not.toHaveClass('basic-dice--rolling');
  });

  it('switches to the flat board with flat dice if a mounted canvas loses its context', async () => {
    await mountBoard();
    fireEvent(screen.getByTestId('dice'), new Event('webglcontextlost', { bubbles: false }));
    expect(screen.getByLabelText('Dice showing 2 and 3')).toBeVisible();
    expect(screen.getByRole('img', { name: 'Alex on space 0' })).toBeVisible();
    expect(screen.queryByTestId('dice')).not.toBeInTheDocument();
  });

  it('contains scene or chunk failures without losing board controls or turn completion', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    dice.fail = true;
    const { update, callbacks } = await mountBoard();
    act(() => vi.advanceTimersByTime(16));
    // The flat board takes over, with its own small 3D dice view.
    expect(screen.getByTestId('flat-dice')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Alex on space 0' })).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'View Go' })).toHaveLength(20);
    update(makeState(1, 1, 'MOVING'));
    act(() => vi.advanceTimersByTime(DICE_ROLL_LIMIT_MS));
    act(() => vi.advanceTimersByTime(0));
    act(() => vi.advanceTimersByTime(TOKEN_STEP_MS));
    expect(callbacks.onMovementComplete).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalled();
  });
});
