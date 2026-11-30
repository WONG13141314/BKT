import { AnswerResult, Player, PublicDuelState, formatRM } from '../types/game.types';
import { AnswerFeedback } from './AnswerFeedback';
import { bandInk } from './ChallengeDialog';
import './MathDuel.css';
// The Continue button shares the answer card's style.
import './AnswerFeedback.css';
import { ArrowRight, Check, Crown, Landmark, Shield, X } from 'lucide-react';
import { useEffect, useId, useRef, type CSSProperties } from 'react';
import { celebrateDuelWin } from './celebrate';
import { centreOf, flyMoney, floatTag } from './money/moneyFlight';
import { useDialogFocus } from '../../../shared/hooks/useDialogFocus';

interface MathDuelProps {
  duel: PublicDuelState;
  players: Player[];
  myPlayerId: string;
  questionSlot: React.ReactNode;
  isMyTurnToAnswer: boolean;
  answerResult?: AnswerResult | null;
  onContinue?: () => void;
  /** The property's colour band, when it has one. */
  tileColour?: string | null;
  /** The owner has every space of this colour, which doubles the rent. */
  fullSet?: boolean;
  /** A coin of the rent lands, for its clink. */
  onCoin?: () => void;
}

type FighterState = 'thinking' | 'answered' | 'right' | 'wrong';

/**
 * A Math Duel: a player lands on someone's property, and both answer one
 * question to settle the rent. An upright card in the property's colours,
 * the two pieces facing each other, then the question; afterwards, who won
 * and where the money goes.
 */
export function MathDuel({
  duel,
  players,
  myPlayerId,
  questionSlot,
  isMyTurnToAnswer,
  answerResult,
  onContinue,
  tileColour,
  fullSet = false,
  onCoin,
}: MathDuelProps) {
  const resolved = duel.resolution;

  const seatOf = (seatId: string) => players.find((p) => p.id === seatId) ?? null;
  const visitor = seatOf(duel.challenger.playerId);
  const owner = seatOf(duel.owner.playerId);

  const isMe = (seatId: string) => {
    const seat = seatOf(seatId);
    return !!seat && (seat.playerId === myPlayerId || seat.id === myPlayerId);
  };

  const amVisitor = isMe(duel.challenger.playerId);
  const amOwner = isMe(duel.owner.playerId);
  const amDuellist = amVisitor || amOwner;
  const titleId = useId();
  const duelRef = useRef<HTMLDivElement>(null);
  const isAnswerDialog = (!!resolved && !!onContinue) || (amDuellist && isMyTurnToAnswer);
  useDialogFocus(isAnswerDialog, duelRef);

  const visitorName = visitor?.name ?? 'Visitor';
  const ownerName = owner?.name ?? 'Owner';
  const pays = amVisitor ? 'You pay' : `${visitorName} pays`;

  const winner = resolved?.outcome === 'CHALLENGER_WINS' ? 'visitor' : resolved?.outcome === 'OWNER_WINS' ? 'owner' : null;
  // Winning a duel: confetti from your side of the card, once.
  const iWon = (winner === 'visitor' && amVisitor) || (winner === 'owner' && amOwner);
  const celebrated = useRef<string | null>(null);
  useEffect(() => {
    if (!iWon || celebrated.current === duel.id) return;
    celebrated.current = duel.id;
    const timer = window.setTimeout(() => celebrateDuelWin(duelRef.current?.querySelector('.duel-faceoff') ?? null, winner === 'visitor' ? 'left' : 'right'), 250);
    return () => window.clearTimeout(timer);
  }, [iWon, duel.id, winner]);
  const outcomeTitle = resolved
    ? {
        CHALLENGER_WINS: amVisitor ? 'You win!' : `${visitorName} wins!`,
        OWNER_WINS: amOwner ? 'You win!' : `${ownerName} wins!`,
        DRAW_BOTH: 'Both right!',
        DRAW_NEITHER: 'Both wrong',
      }[resolved.outcome]
    : null;

  // The rent flies from the visitor's piece to the owner's; a landlord bonus
  // then flies in from the bank. Played once per duel, for the whole table.
  const payerRef = useRef<HTMLSpanElement>(null);
  const payeeRef = useRef<HTMLSpanElement>(null);
  const bankRef = useRef<HTMLSpanElement>(null);
  const coinRef = useRef(onCoin);
  coinRef.current = onCoin;
  const paid = useRef<string | null>(null);
  const rentPaid = resolved?.rentPaid ?? 0;
  const bonus = resolved?.landlordBonus ?? 0;
  useEffect(() => {
    if (!resolved || paid.current === duel.id || (rentPaid <= 0 && bonus <= 0)) return;
    paid.current = duel.id;
    const bounce = () => {
      payeeRef.current?.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(1.22) translateY(-3px)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' });
      coinRef.current?.();
    };
    const timer = window.setTimeout(() => {
      const payer = centreOf(payerRef.current);
      const payee = centreOf(payeeRef.current);
      if (!payee) return;
      let after = 0;
      if (rentPaid > 0 && payer) {
        payerRef.current?.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(0.86)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' });
        floatTag({ x: payer.x + 52, y: payer.y + 26 }, -rentPaid, { small: true });
        after = flyMoney(payer, payee, rentPaid, { small: true, onLand: bounce });
        floatTag({ x: payee.x - 52, y: payee.y + 26 }, rentPaid, { small: true, delay: after - 150 });
      }
      const bank = centreOf(bankRef.current);
      if (bonus > 0 && bank) {
        const landed = flyMoney(bank, payee, bonus, { small: true, delay: after + 250, onLand: bounce });
        floatTag({ x: payee.x - 52, y: payee.y + 26 }, bonus, { small: true, delay: landed - 150 });
      }
    }, 550);
    return () => window.clearTimeout(timer);
  }, [resolved, duel.id, rentPaid, bonus]);

  const stateOf = (side: PublicDuelState['challenger'], correct: boolean | undefined): FighterState =>
    resolved ? (correct ? 'right' : 'wrong') : side.hasAnswered ? 'answered' : 'thinking';

  // Who pays what, as plain sentences under the picture of the money moving.
  let moneyLine = '';
  if (resolved) {
    if (resolved.shieldBlocked) moneyLine = `${visitorName}'s Rent Shield blocked the ${formatRM(resolved.shieldBlocked)} rent.`;
    // A right answer that still costs money needs its reason, or it feels like a penalty.
    else if (resolved.outcome === 'DRAW_BOTH' && resolved.rentPaid > 0 && resolved.rentPaid < duel.rentAmount) {
      moneyLine = `Rent is halved: ${amVisitor ? 'you pay' : `${visitorName} pays`} ${formatRM(resolved.rentPaid)} instead of ${formatRM(duel.rentAmount)} to ${amOwner ? 'you' : ownerName}.`;
    }
    else if (resolved.rentPaid > 0) moneyLine = `${pays} ${formatRM(resolved.rentPaid)} to ${amOwner ? 'you' : ownerName}.`;
    else moneyLine = `${pays} no rent.`;
  }
  const bonusLine = resolved && resolved.landlordBonus > 0
    ? `${amOwner ? 'You get' : `${ownerName} gets`} +${formatRM(resolved.landlordBonus)} from the bank for a right answer.`
    : '';

  const band = tileColour ?? '#ffbd19';
  const colours = {
    '--visitor': visitor?.color ?? '#4a90d9',
    '--owner': owner?.color ?? '#ef3e4d',
    '--band': band,
    '--band-ink': bandInk(band),
  } as CSSProperties;

  return (
    <div className="duel-overlay">
      <div
        ref={duelRef}
        className={`duel-card-modal ${resolved ? 'duel-card-modal--resolved' : ''}`}
        style={colours}
        onClick={(e) => e.stopPropagation()}
        role={isAnswerDialog ? 'dialog' : 'status'}
        aria-modal={isAnswerDialog ? 'true' : undefined}
        aria-labelledby={titleId}
        tabIndex={isAnswerDialog ? -1 : undefined}
      >
        <header className="duel-header">
          <span className="duel-kicker">{duel.tileName}</span>
          <h3 id={titleId} className="duel-title">Math Duel</h3>
        </header>
        <p className="duel-subtitle">
          {amVisitor ? 'You' : visitorName} landed on {amOwner ? 'your' : `${ownerName}'s`} {duel.tileName}.
          {' '}Rent is {formatRM(duel.rentAmount)}{fullSet ? ' (×2 full set)' : ''}.
        </p>

        <div className="duel-faceoff">
          <Fighter role="visitor" player={visitor} name={amVisitor ? 'You' : visitorName} isMe={amVisitor}
            state={stateOf(duel.challenger, resolved?.challengerCorrect)} isWinner={winner === 'visitor'} isLoser={winner === 'owner'} />
          <span className="duel-vs" aria-hidden="true">VS</span>
          <Fighter role="owner" player={owner} name={amOwner ? 'You' : ownerName} isMe={amOwner}
            state={stateOf(duel.owner, resolved?.ownerCorrect)} isWinner={winner === 'owner'} isLoser={winner === 'visitor'} />
        </div>

        <div className="duel-content">
          {resolved ? (
            <div className="duel-result">
              <div className="duel-result__title">{outcomeTitle}</div>
              <div className="duel-result__money">
                {resolved.shieldBlocked ? (
                  <span className="duel-result__flow duel-result__flow--blocked"><Shield size={26} aria-hidden="true" /></span>
                ) : resolved.rentPaid > 0 || resolved.landlordBonus > 0 ? (
                  <span className="duel-result__flow" aria-hidden="true">
                    <span className="duel-result__party">
                      <MiniPiece player={visitor} pieceRef={payerRef} />
                      <small>{amVisitor ? 'You' : visitorName}</small>
                    </span>
                    <span className="duel-result__track">
                      <svg viewBox="0 0 100 30" preserveAspectRatio="none"><path d="M2 26 Q50 -6 98 26" /></svg>
                      {resolved.rentPaid > 0 && <span className="duel-result__amount">{formatRM(resolved.rentPaid)} rent</span>}
                    </span>
                    <span className="duel-result__party">
                      <MiniPiece player={owner} pieceRef={payeeRef} />
                      <small>{amOwner ? 'You' : ownerName}</small>
                    </span>
                  </span>
                ) : null}
                <p className="duel-result__line">{moneyLine}</p>
                {bonusLine && (
                  <p className="duel-result__bonus">
                    <span className="duel-result__bank" ref={bankRef}><Landmark size={15} aria-hidden="true" /></span>
                    {bonusLine}
                  </p>
                )}
              </div>
              {answerResult ? (
                <AnswerFeedback result={answerResult} onContinue={onContinue} inDuel />
              ) : onContinue ? (
                <button type="button" className="answer-feedback__continue" onClick={onContinue} autoFocus>
                  Continue
                  <ArrowRight size={18} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          ) : isMyTurnToAnswer ? (
            questionSlot
          ) : amDuellist ? (
            <div className="duel-waiting">
              <p>Your answer is in. Waiting for {amVisitor ? ownerName : visitorName}…</p>
            </div>
          ) : (
            <div className="duel-waiting">
              <p>{visitorName} and {ownerName} are answering a question.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** One duellist: their piece in a ring of their colour, their name, and how they are doing. */
function Fighter({ role, player, name, state, isMe, isWinner, isLoser }: {
  role: 'visitor' | 'owner';
  player: Player | null;
  name: string;
  state: FighterState;
  isMe: boolean;
  isWinner: boolean;
  isLoser: boolean;
}) {
  const status = { thinking: 'Thinking', answered: 'Answer in', right: 'Right', wrong: 'Wrong' }[state];
  return (
    <div className={`duel-fighter duel-fighter--${role} duel-fighter--${state}${isMe ? ' duel-fighter--me' : ''}${isWinner ? ' duel-fighter--winner' : ''}${isLoser ? ' duel-fighter--loser' : ''}`}>
      <span className="duel-fighter__portrait">
        {player && <img className="duel-fighter__piece" src={`/tokens/${player.tokenType}.webp`} alt="" draggable={false} />}
        {isWinner && <Crown className="duel-fighter__crown" size={24} aria-hidden="true" />}
        {(state === 'right' || state === 'wrong') && (
          <span className={`duel-fighter__mark duel-fighter__mark--${state}`} aria-hidden="true">
            {state === 'right' ? <Check size={15} strokeWidth={4} /> : <X size={15} strokeWidth={4} />}
          </span>
        )}
      </span>
      <span className="duel-fighter__text">
        <small>{role === 'visitor' ? 'Visitor' : 'Owner'}</small>
        <strong>{name}</strong>
        <span className="duel-fighter__status">
          {status}
          {state === 'thinking' && <span className="duel-fighter__dots" aria-hidden="true"><i /><i /><i /></span>}
        </span>
      </span>
    </div>
  );
}

/** A small piece in its player's ring, for the picture of the rent moving. */
function MiniPiece({ player, pieceRef }: { player: Player | null; pieceRef?: React.Ref<HTMLSpanElement> }) {
  return (
    <span ref={pieceRef} className="duel-mini" style={{ '--ring': player?.color ?? '#111' } as CSSProperties}>
      {player && <img src={`/tokens/${player.tokenType}.webp`} alt="" draggable={false} />}
    </span>
  );
}
