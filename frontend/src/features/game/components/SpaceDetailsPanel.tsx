import { ReactNode } from 'react';
import { X } from 'lucide-react';
import { GameState, formatRM } from '../types/game.types';
import { COLOR_GROUP_PRESENTATION } from '../config/board.presentation';
import { purchaseQuote } from '../utils/purchasePrice';
import { FULL_SET_RENT_MULTIPLIER, ownsFullSet } from '../utils/fullSet';
import './SpaceDetailsPanel.css';

const SPECIAL_COPY: Record<string, string> = {
  GO: 'Pass Mula to collect RM100 from the bank.',
  CHALLENGE_CARD: 'Take a Challenge Card. Some cards give you a maths question to answer.',
  JAIL: 'Answer a question to get out, pay RM50, or wait a turn.',
  GO_TO_JAIL: 'Go straight to Penjara. You do not collect RM100.',
  LUCKY_BREAK: 'Get money or a free house from the bank.',
  TAX: 'Pay the amount shown to the bank.',
  REST: 'A quiet space. Nothing to pay.',
};

interface Props {
  gameState: GameState;
  tileIndex: number;
  landed: boolean;
  children?: ReactNode;
  /** Shown as a close button when the learner opened this space themselves. */
  onClose?: () => void;
}

export function SpaceDetailsPanel({ gameState, tileIndex, landed, children, onClose }: Props) {
  const tile = gameState.tiles[tileIndex] ?? gameState.tiles[0];
  if (!tile) return null;
  const property = gameState.properties.find((item) => item.tileIndex === tile.index);
  const owner = property?.ownerId ? gameState.players.find((player) => player.id === property.ownerId) : null;
  const groupColor = tile.colorGroup ? COLOR_GROUP_PRESENTATION[tile.colorGroup] : null;
  const fullSet = ownsFullSet(gameState, owner?.id, tile.index);
  const rentMultiplier = fullSet ? FULL_SET_RENT_MULTIPLIER : 1;
  const currentRent = (property?.isLeveledUp ? tile.leveledRent : tile.baseRent) * rentMultiplier;
  const isProperty = tile.type === 'PROPERTY';
  const typeLabel = tile.type.replace(/_/g, ' ');
  // "CHALLENGE CARD" above "Challenge Card" says the same thing twice.
  const showTypeLabel = isProperty || typeLabel.toLowerCase() !== tile.name.toLowerCase();
  // The same price the Buy button charges, so a learner never sees two prices.
  const quote = gameState.pendingTileEvent?.tileIndex === tile.index ? purchaseQuote(gameState) : null;
  const priceLabel = quote?.source === 'discountCard' ? 'Price with −30% card'
    : quote?.source === 'bankOffer' ? 'Price with 20% off' : 'Purchase price';

  return (
    <aside className={`space-details ${isProperty ? 'space-details--property' : 'space-details--event'}`}>
      <div className="space-details__ribbon">
        {landed ? 'LANDED HERE' : 'SPACE DETAILS'}
        {onClose && (
          <button type="button" className="space-details__close" onClick={onClose} aria-label="Close space details">
            <X size={14} aria-hidden="true" />
          </button>
        )}
      </div>
      <header className="space-details__header" style={{ '--deed-color': groupColor ?? '#e0aaff' } as React.CSSProperties}>
        {showTypeLabel && <small>{isProperty ? 'TITLE DEED' : typeLabel}</small>}
        <h2>{tile.name}</h2>
        {isProperty && <span>{owner ? `Owned by ${owner.name}` : 'Unowned property'}</span>}
      </header>

      <div className="space-details__body">
        {isProperty ? (
          <>
            <dl className="space-details__facts">
              <div>
                <dt>{priceLabel}</dt>
                <dd>{formatRM(quote?.price ?? tile.price)}</dd>
              </div>
              <div>
                <dt>Current rent{fullSet && <span className="space-details__full-set">×2 full set</span>}</dt>
                <dd>{formatRM(currentRent)}</dd>
              </div>
              <div><dt>Rent with house</dt><dd>{formatRM(tile.leveledRent * rentMultiplier)}</dd></div>
              <div><dt>Build house cost</dt><dd>{formatRM(tile.buildCost)}</dd></div>
            </dl>
            <div className={`space-details__house ${property?.isLeveledUp ? 'is-built' : ''}`}>
              <span className="space-details__house-icon" />
              <div><small>BUILDING STATUS</small><strong>{property?.isLeveledUp ? 'HOUSE BUILT' : 'NO HOUSE'}</strong></div>
            </div>
          </>
        ) : (
          <p className="space-details__description">{SPECIAL_COPY[tile.type] ?? 'Resolve this board event.'}</p>
        )}
        {children && <div className="space-details__actions">{children}</div>}
      </div>
    </aside>
  );
}
