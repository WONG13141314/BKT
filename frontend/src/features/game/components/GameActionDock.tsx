import { ArrowRight, Banknote, DollarSign, House, Hourglass, Lock, Zap } from 'lucide-react';
import type { GameState, Player } from '../types/game.types';
import { formatRM, GAME_CONSTANTS } from '../types/game.types';
import { usePhaseCountdown } from '../hooks/usePhaseCountdown';
import { purchaseQuote } from '../utils/purchasePrice';
import { ownsFullSet } from '../utils/fullSet';
import './GameActionDock.css';

export interface GameActionDockProps {
  state: GameState;
  currentPlayer: Player | null;
  isMyTurn: boolean;
  selectedTile: number;
  isBoardAnimating: boolean;
  isHoldingDuelResult: boolean;
  onRoll(): void;
  onBuyFull(): void;
  onSmartBuy(): void;
  onSkipBuy(): void;
  onJailMath(): void;
  onJailBail(): void;
  onJailWait(): void;
  onBuild(tileIndex: number): void;
  onEndTurn(): void;
  /** Present once the drawn card is held up on the board, to carry it out. */
  onCardDone?(): void;
}

export function GameActionDock({
  state,
  currentPlayer,
  isMyTurn,
  selectedTile,
  isBoardAnimating,
  isHoldingDuelResult,
  onRoll,
  onBuyFull,
  onSmartBuy,
  onSkipBuy,
  onJailMath,
  onJailBail,
  onJailWait,
  onBuild,
  onEndTurn,
  onCardDone,
}: GameActionDockProps) {
  const secondsLeft = usePhaseCountdown(state);
  if (!isMyTurn || isBoardAnimating) return null;

  const phase = state.turnPhase;
  const pending = state.pendingTileEvent;
  /** A house can go on this space now: the player's, no house yet, whole colour owned, affordable. */
  const canBuildOn = (tileIndex: number) => {
    const tile = state.tiles[tileIndex];
    const property = state.properties.find((item) => item.tileIndex === tileIndex);
    return phase === 'END_TURN'
      && !!currentPlayer
      && tile?.type === 'PROPERTY'
      && property?.ownerId === currentPlayer.id
      && property.isLeveledUp === false
      && ownsFullSet(state, currentPlayer.id, tileIndex)
      && (currentPlayer.hasLevelUpToken || currentPlayer.money >= tile.buildCost);
  };
  // The space the player picked on the board, or else the first one they can build on,
  // so the button shows without having to know to tap a property first.
  const buildTile = canBuildOn(selectedTile)
    ? selectedTile
    : state.tiles.find((tile) => canBuildOn(tile.index))?.index ?? null;
  const selected = buildTile === null ? null : state.tiles[buildTile];
  const canBuild = buildTile !== null;

  if (phase === 'ROLL_PHASE') {
    return (
      <div className="game-action-dock" id="game-actions" aria-label="Game actions">
        <button className="action-btn action-btn--primary" onClick={onRoll}>Roll Dice</button>
        <DeadlineNote seconds={secondsLeft} action="Rolls automatically" />
      </div>
    );
  }

  if (phase === 'BUY_DECISION' && pending) {
    const price = purchaseQuote(state, currentPlayer)?.price ?? pending.propertyPrice ?? 0;
    return (
      <div className="game-action-dock game-action-dock--decision" id="game-actions" aria-label="Property actions">
        {!pending.bankOfferAttempted && (
          <button className="action-btn action-btn--primary" onClick={onSmartBuy}>
            <Zap size={17} aria-hidden="true" /> Answer for 20% Off
          </button>
        )}
        <button
          className="action-btn action-btn--secondary"
          onClick={onBuyFull}
          disabled={(currentPlayer?.money ?? 0) < price}
        >
          <DollarSign size={17} aria-hidden="true" />
          {pending.bankOfferApproved ? 'Buy with 20% Off' : 'Buy Property'} · {formatRM(price)}
        </button>
        <button className="action-btn action-btn--ghost" onClick={onSkipBuy}>Skip Purchase</button>
        <DeadlineNote seconds={secondsLeft} action="Skips the purchase" />
      </div>
    );
  }

  if (phase === 'CARD_DRAW' && onCardDone) {
    const isMathCard = state.pendingTileEvent?.card?.isMathCard;
    return (
      <div className="game-action-dock" id="game-actions" aria-label="Challenge Card">
        <button className="action-btn action-btn--primary" onClick={onCardDone} autoFocus>
          {isMathCard ? 'Solve it' : 'OK'}
        </button>
      </div>
    );
  }

  if (phase === 'JAIL_DECISION') {
    return (
      <div className="game-action-dock game-action-dock--decision" id="game-actions" aria-label="Jail actions">
        <span className="game-action-dock__label"><Lock size={16} aria-hidden="true" /> Choose an escape</span>
        <button className="action-btn action-btn--primary" onClick={onJailMath}>Math Escape</button>
        <button
          className="action-btn action-btn--secondary"
          onClick={onJailBail}
          disabled={(currentPlayer?.money ?? 0) < GAME_CONSTANTS.BAIL_COST}
        >
          <Banknote size={17} aria-hidden="true" /> Pay Bail ({formatRM(GAME_CONSTANTS.BAIL_COST)})
        </button>
        <button className="action-btn action-btn--ghost" onClick={onJailWait}>
          <Hourglass size={17} aria-hidden="true" /> Wait
        </button>
        <DeadlineNote seconds={secondsLeft} action="Waits in jail" />
      </div>
    );
  }

  if (phase === 'END_TURN') {
    return (
      <div className="game-action-dock" id="game-actions" aria-label="End turn actions">
        {canBuild && (
          <button className="action-btn action-btn--secondary" onClick={() => onBuild(buildTile)}>
            <House size={17} aria-hidden="true" />
            Build House on {selected!.name} ({currentPlayer?.hasLevelUpToken ? 'Free' : formatRM(selected!.buildCost)})
          </button>
        )}
        <button className="action-btn action-btn--end" onClick={onEndTurn} disabled={isHoldingDuelResult}>
          {isHoldingDuelResult ? 'Showing Result…' : 'End Turn'} <ArrowRight size={17} aria-hidden="true" />
        </button>
        <DeadlineNote seconds={secondsLeft} action="Turn ends" />
      </div>
    );
  }

  return null;
}

/** Tells the player what the server will do for them when the phase expires. */
function DeadlineNote({ seconds, action }: { seconds: number | null; action: string }) {
  if (seconds === null) return null;
  return (
    <span
      className={`game-action-dock__deadline${seconds <= 5 ? ' game-action-dock__deadline--urgent' : ''}`}
      role="timer"
    >
      {action} in {seconds}s
    </span>
  );
}
