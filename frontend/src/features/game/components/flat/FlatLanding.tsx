import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Player } from '../../types/game.types';
import type { BoardDuel } from '../board.types';
import { DUEL_CLASH, duelFightKeyframes } from '../board.animation';
import { PIECE } from './FlatPieces';
import { landingCard, type FlatFrame } from './flat.layout';

/**
 * The flat board's landing close-up. Where the 3D camera moves in on a landed
 * space, the board here stays still: the space (marked on the board by its
 * gold lift) appears large and upright in the middle of the screen, with the
 * pieces standing on it, and fades away when the 3D camera would pull out.
 * Only this card animates, so the close-up costs almost nothing to draw.
 */
export function FlatLanding({ index, open, faces, players, frame, stage, duel = null }: {
  /** The landed space, or null. */
  index: number | null;
  /** Shown close up: the 3D table's landing moment. */
  open: boolean;
  faces: Map<number, HTMLCanvasElement>;
  players: Player[];
  frame: FlatFrame;
  stage: { width: number; height: number };
  /** A Math Duel on this space: the two pieces face off on the close-up and bump. */
  duel?: BoardDuel | null;
}) {
  // The last space stays mounted while it fades away.
  const [shown, setShown] = useState<number | null>(index);
  useEffect(() => { if (index !== null) setShown(index); }, [index]);
  // Each hit of a duel knocks the close-up, on top of where it stands.
  const root = useRef<HTMLDivElement>(null);
  const fightAt = duel?.bumpAt ?? null;
  useLayoutEffect(() => {
    const node = root.current;
    if (!node || fightAt === null || typeof node.animate !== 'function') return;
    const shakes = DUEL_CLASH.hits.map((hit, index) => {
      const k = index === 0 ? 6 : 10;
      return node.animate([
        { transform: 'translate(0, 0)' }, { transform: `translate(${k}px, ${-k * 0.6}px)` }, { transform: `translate(${-k * 0.8}px, ${k * 0.4}px)` },
        { transform: `translate(${k * 0.5}px, ${k * 0.3}px)` }, { transform: `translate(${-k * 0.2}px, 0)` }, { transform: 'translate(0, 0)' },
      ], { duration: 340, delay: fightAt + hit - performance.now(), composite: 'add' });
    });
    return () => shakes.forEach((shake) => shake.cancel());
  }, [fightAt]);
  const face = shown !== null ? faces.get(shown) : undefined;
  if (shown === null || !face || stage.width <= 0) return null;

  const card = landingCard(frame, stage.width, stage.height, shown);
  const standing = players.filter((player) => !player.isBankrupt && player.position === shown);
  const pair = duel && duel.tile === shown ? duel : null;
  const visitor = pair ? standing.find((player) => player.id === pair.visitorId) : undefined;
  const owner = pair ? standing.find((player) => player.id === pair.ownerId) : undefined;
  const duelling = !!visitor && !!owner;
  const here = duelling ? standing.filter((player) => player !== visitor && player !== owner) : standing;
  const isOpen = open && index === shown;
  // Animation delays from now, so the bump lands at the same moment as on the 3D table.
  const now = performance.now();
  const bumpDelay = pair?.bumpAt != null ? pair.bumpAt - now : null;

  return (
    <div
      ref={root}
      className={`flat-landing${isOpen ? ' flat-landing--open' : ''}`}
      style={{ width: card.width, height: card.height, marginLeft: -card.width / 2, marginTop: -card.height / 2, transform: isOpen ? card.open : card.closed }}
      aria-hidden="true"
    >
      <LandingFace face={face} width={card.width} height={card.height} />
      {here.map((player, slot) => {
        // The pieces stand in a row along the bottom edge, from the right-hand
        // corner. In the middle of the space they covered its name, which is
        // the one thing the close-up is there to show.
        const scale = card.unit * 0.62;
        const ring = PIECE.ring.radius * 2 * scale;
        const body = PIECE.body * scale;
        const left = card.width - ring * (0.55 + slot * 0.95);
        const top = card.height - ring * 0.2;
        return (
          <span key={player.id}>
            <span
              className="flat-landing__ring"
              style={{ left: left - ring / 2, top: top - ring / 2, width: ring, height: ring, borderWidth: PIECE.ring.width * scale, borderColor: player.color }}
            />
            <img
              className="flat-landing__piece"
              src={`/tokens/${player.tokenType}.webp`}
              alt=""
              draggable={false}
              style={{ left: left - PIECE.anchor.x * body, top: top - PIECE.anchor.y * body, width: body, height: body }}
            />
          </span>
        );
      })}
      {duelling && [visitor!, owner!].map((player, side) => (
        <FlatDuellist key={player.id} player={player} side={side === 0 ? 1 : -1} card={card} bumpAt={pair?.bumpAt ?? null} />
      ))}
      {duelling && bumpDelay !== null && DUEL_CLASH.hits.map((hit, index) => (
        <span
          key={hit}
          className={`flat-landing__clash${index > 0 ? ' flat-landing__clash--big' : ''}`}
          style={{ left: card.width / 2, top: card.height - card.unit * 0.55, width: card.unit * 1.8, height: card.unit * 1.8, animationDelay: `${bumpDelay + hit}ms` }}
        />
      ))}
    </div>
  );
}

/**
 * One duellist on the close-up. It plays the same fight as the 3D pieces:
 * wind up, charge, crash and be knocked back, then leap and slam harder.
 */
function FlatDuellist({ player, side, card, bumpAt }: {
  player: Player;
  /** 1 on the left, facing right; -1 on the right, facing left. */
  side: 1 | -1;
  card: { width: number; height: number; unit: number };
  /** When the fight begins (performance.now() time), or null. */
  bumpAt: number | null;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const scale = card.unit * 0.8;
  const ring = PIECE.ring.radius * 2 * scale;
  const body = PIECE.body * scale;
  const left = card.width * (side === 1 ? 0.3 : 0.7);
  const top = card.height - ring * 0.25;
  const reach = card.width * 0.4 * DUEL_CLASH.reach * side;
  const rise = body * 0.55;
  useLayoutEffect(() => {
    const node = element.current;
    if (!node || bumpAt === null || typeof node.animate !== 'function') return;
    const keyframes = duelFightKeyframes().map((key) => ({
      offset: key.offset,
      easing: 'ease-in-out',
      transform: `translate(${key.lunge * reach}px, ${-key.lift * rise}px) rotate(${key.lean * side * 57.3}deg) scale(${1 / Math.sqrt(key.squash)}, ${key.squash})`,
    }));
    const fight = node.animate(keyframes, { duration: DUEL_CLASH.fightMs, delay: bumpAt - performance.now(), fill: 'both' });
    return () => fight.cancel();
  }, [bumpAt, reach, rise, side]);
  return (
    <span ref={element} className="flat-landing__duellist" style={{ left, top }}>
      <span
        className="flat-landing__ring"
        style={{ left: -ring / 2, top: -ring / 2, width: ring, height: ring, borderWidth: PIECE.ring.width * scale, borderColor: player.color }}
      />
      <img
        className={`flat-landing__piece${side === -1 ? ' flat-landing__piece--mirrored' : ''}`}
        src={`/tokens/${player.tokenType}.webp`}
        alt=""
        draggable={false}
        style={{ left: -PIECE.anchor.x * body, top: -PIECE.anchor.y * body, width: body, height: body }}
      />
    </span>
  );
}

/** Room round the card for its glow and shadow, in CSS pixels. */
const GLOW = 28;

/**
 * The close-up's printed face with its gold edge, glow and shadow drawn in
 * once: live CSS shadows would be recalculated on every frame it grows.
 */
function LandingFace({ face, width, height }: { face: HTMLCanvasElement; width: number; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element || width <= 0 || height <= 0) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    element.width = Math.round((width + GLOW * 2) * ratio);
    element.height = Math.round((height + GLOW * 2) * ratio);
    const context = element.getContext('2d');
    if (!context) return;
    context.scale(ratio, ratio);
    context.translate(GLOW, GLOW);
    context.imageSmoothingQuality = 'high';
    const edge = { x: 0, y: 0, w: width, h: height, r: 6 };
    // A drop shadow below, then a warm gold glow all round, then the face and its gold border.
    context.save();
    context.shadowColor = 'rgba(0, 0, 0, 0.4)';
    context.shadowBlur = 24;
    context.shadowOffsetY = 12;
    context.fillStyle = '#ffbd19';
    context.beginPath();
    context.roundRect(edge.x, edge.y, edge.w, edge.h, edge.r);
    context.fill();
    context.shadowColor = 'rgba(255, 189, 25, 0.55)';
    context.shadowBlur = 22;
    context.shadowOffsetY = 0;
    context.fill();
    context.restore();
    const border = 4;
    context.drawImage(face, border, border, width - border * 2, height - border * 2);
  }, [face, width, height]);
  return (
    <canvas
      ref={canvas}
      className="flat-landing__face"
      style={{ left: -GLOW, top: -GLOW, width: width + GLOW * 2, height: height + GLOW * 2 }}
      aria-hidden="true"
    />
  );
}
