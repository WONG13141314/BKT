import { AnswerResult, Player, PublicDuelState, formatRM } from '../types/game.types';
import { AnswerFeedback } from './AnswerFeedback';
import { bandInk } from './ChallengeDialog';
import './MathDuel.css';
// The Continue button shares the answer card's style.
import './AnswerFeedback.css';
import { ArrowRight, Check, Coins, Crown, House, Landmark, Shield, X, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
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
  /** This player's duel question, while they answer: its clock drives the speed coins. */
  myQuestion?: { timeLimit: number; expiresAt: number } | null;
}

/** Most speed coins one answer can win (matches the server's SPEED_COIN_MAX). */
const SPEED_COIN_MAX = 30;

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
  myQuestion = null,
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

  // Speed Duel: the money sits under each player as small chips (rent, speed
  // coins, the bank's bonus), so the result needs only one or two short lines.
  const speed = resolved?.speed;
  const visitorLabel = amVisitor ? 'You' : visitorName;
  const ownerLabel = amOwner ? 'You' : ownerName;
  const chipsFor = (role: 'visitor' | 'owner'): MoneyChip[] => {
    if (!resolved || !speed) return [];
    const rent = role === 'visitor' ? -resolved.rentPaid : resolved.rentPaid;
    const coins = role === 'visitor' ? speed.challenger.coins : speed.owner.coins;
    const bank = role === 'owner' ? resolved.landlordBonus : 0;
    return ([
      { icon: House, label: 'Rent', amount: rent },
      { icon: Coins, label: 'Speed coins', amount: coins },
      { icon: Landmark, label: 'From the bank', amount: bank },
    ] as MoneyChip[]).filter((chip) => chip.amount !== 0);
  };
  const quickerName = winner === 'visitor' ? visitorLabel : ownerLabel;
  const speedLines = resolved && speed ? [
    resolved.decidedBySpeed ? `Both right. ${quickerName} ${quickerName === 'You' ? 'were' : 'was'} quicker.` : '',
    resolved.shieldBlocked ? moneyLine : resolved.rentPaid > 0 ? '' : 'No rent paid',
    rushedLine([
      ...(speed.challenger.coins < 0 ? [visitorLabel] : []),
      ...(speed.owner.coins < 0 ? [ownerLabel] : []),
    ]),
  ].filter(Boolean) : [];
  const myUsualMs = duel.speed ? (amVisitor ? duel.speed.challengerUsualMs : amOwner ? duel.speed.ownerUsualMs : null) : null;

  // Each side's coins rise or fall beside their piece once the duel settles.
  const coined = useRef<string | null>(null);
  useEffect(() => {
    if (!speed || coined.current === duel.id) return;
    coined.current = duel.id;
    const timer = window.setTimeout(() => {
      const card = duelRef.current;
      const at = (role: string) => centreOf(card?.querySelector(`.duel-fighter--${role} .duel-fighter__portrait`) ?? null);
      const visitorAt = at('visitor');
      const ownerAt = at('owner');
      if (visitorAt) floatTag({ x: visitorAt.x, y: visitorAt.y - 30 }, speed.challenger.coins, { small: true });
      if (ownerAt) floatTag({ x: ownerAt.x, y: ownerAt.y - 30 }, speed.owner.coins, { small: true });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [speed, duel.id]);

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
          {duel.speed && !resolved && <> Right and quick wins speed coins.</>}
        </p>

        <div className="duel-faceoff">
          <Fighter role="visitor" player={visitor} name={amVisitor ? 'You' : visitorName} isMe={amVisitor}
            state={stateOf(duel.challenger, resolved?.challengerCorrect)} isWinner={winner === 'visitor'} isLoser={winner === 'owner'}
            chips={chipsFor('visitor')} />
          <span className="duel-vs" aria-hidden="true">VS</span>
          <Fighter role="owner" player={owner} name={amOwner ? 'You' : ownerName} isMe={amOwner}
            state={stateOf(duel.owner, resolved?.ownerCorrect)} isWinner={winner === 'owner'} isLoser={winner === 'visitor'}
            chips={chipsFor('owner')} />
        </div>

        <div className="duel-content">
          {resolved ? (
            <div className="duel-result">
              <div className="duel-result__title">{outcomeTitle}</div>
              {speed ? (
                <div className="duel-result__money">
                  {resolved.rentPaid > 0 && (
                    <span className="duel-result__flow" aria-hidden="true">
                      <span className="duel-result__party">
                        <MiniPiece player={visitor} pieceRef={payerRef} />
                        <small>{visitorLabel}</small>
                      </span>
                      <span className="duel-result__track">
                        <svg viewBox="0 0 100 30" preserveAspectRatio="none"><path d="M2 26 Q50 -6 98 26" /></svg>
                        <span className="duel-result__amount">{formatRM(resolved.rentPaid)} rent</span>
                      </span>
                      <span className="duel-result__party">
                        <MiniPiece player={owner} pieceRef={payeeRef} />
                        <small>{ownerLabel}</small>
                      </span>
                    </span>
                  )}
                  {speedLines.map((line, index) => (
                    <p key={line} className={index === 0 && resolved.decidedBySpeed ? 'duel-result__line' : 'duel-result__note'}>{line}</p>
                  ))}
                </div>
              ) : (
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
              )}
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
            <>
              {myUsualMs !== null && myQuestion && (
                <SpeedCoins startedAt={myQuestion.expiresAt - myQuestion.timeLimit * 1_000} usualMs={myUsualMs} />
              )}
              {questionSlot}
            </>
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

/** Who lost speed coins for a rushed wrong answer, as one short line. */
function rushedLine(names: string[]): string {
  if (names.length === 0) return '';
  if (names.length === 2) return 'Both too rushed: lost speed coins';
  return `${names[0] === 'You' ? 'You were' : `${names[0]} was`} too rushed: lost speed coins`;
}

/** One amount of money a duellist won or lost, and where it came from. */
interface MoneyChip {
  icon: LucideIcon;
  label: string;
  amount: number;
}

/** One duellist: their piece in a ring of their colour, their name, and how they are doing. */
function Fighter({ role, player, name, state, isMe, isWinner, isLoser, chips = [] }: {
  role: 'visitor' | 'owner';
  player: Player | null;
  name: string;
  state: FighterState;
  isMe: boolean;
  isWinner: boolean;
  isLoser: boolean;
  /** Speed Duel: what this duellist won or lost, once it settles. */
  chips?: MoneyChip[];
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
        {chips.length > 0 && (
          <span className="duel-chips">
            {chips.map(({ icon: Icon, label, amount }) => (
              <span key={label} className="duel-chip" aria-label={`${label} ${amount > 0 ? '+' : '−'}${formatRM(Math.abs(amount))}`}>
                <Icon size={14} aria-hidden="true" />
                <span className={`duel-chip__amount duel-chip__amount--${amount > 0 ? 'gain' : 'loss'}`}>
                  {amount > 0 ? '+' : '−'}{formatRM(Math.abs(amount))}
                </span>
              </span>
            ))}
          </span>
        )}
      </span>
    </div>
  );
}

/**
 * Speed Duel: the coins this answer would win, shrinking from the moment the
 * question appeared. Half are gone at the player's usual time (the dashed
 * mark), all of them at twice it. Laid out like the question's own timer.
 */
function SpeedCoins({ startedAt, usualMs }: { startedAt: number; usualMs: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, []);
  const share = Math.min(Math.max(1 - (now - startedAt) / (2 * usualMs), 0), 1);
  const coins = Math.round(SPEED_COIN_MAX * share);
  return (
    <div className="duel-speed" role="status" aria-live="off" aria-label={`Speed coins: ${formatRM(coins)}`}>
      <strong className="duel-speed__amount"><Coins size={16} aria-hidden="true" />{formatRM(coins)}</strong>
      <div className="duel-speed__track">
        <div className="duel-speed__fill" style={{ width: `${share * 100}%` }} />
        <span className="duel-speed__usual" title="Your usual time" />
      </div>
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
