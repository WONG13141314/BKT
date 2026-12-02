// How many questions a player meets in a game, and from which events: measured
// by playing bot-only games on the real engine (plan #19). The simulation then
// draws its question contexts from this mix, so a simulated game asks the kind
// of questions a real one does.
import { createGameService } from '../features/game/game.runtime';
import { isBotControlled } from '../features/game/bot.engine';
import type { ChallengeContext } from '../features/game/game.types';

export type GameContext = Exclude<ChallengeContext, 'WARMUP'>;

export interface QuestionMix {
  games: number;
  players: number;
  rounds: number;
  /** Questions per player per game: mean and the 10th, 50th and 90th percentiles. */
  perPlayer: { mean: number; p10: number; p50: number; p90: number };
  /** Share of questions from each event. */
  share: Record<GameContext, number>;
  /** Every player's question count, smallest first: the spread a real game gives. */
  counts: number[];
}

const percentile = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];

/** Plays `games` four-bot games of `rounds` rounds and counts each player's questions. */
export async function measureQuestionMix(games = 300, rounds = 12): Promise<QuestionMix> {
  const service = createGameService({ persistence: {
    newGameId: () => 'mix', loadMasteryPriorsAfterWrites: async () => new Map(), recordAttempt: () => {},
  } });
  const counts: number[] = [];
  const byContext: Record<GameContext, number> = { SMART_BUY: 0, MATH_DUEL: 0, CHALLENGE_CARD: 0, JAIL_ESCAPE: 0 };

  for (let g = 0; g < games; g++) {
    const id = `game_MIX${g}`;
    const seats = [0, 1, 2, 3].map((i) => ({
      id: `s${i}`, playerId: `bot_${i}`, name: `Bot ${i}`, color: '#000', order: i, isBot: true, botDifficulty: 'medium' as const,
    }));
    await service.createGame(id, seats);
    service.replaceState(id, { ...service.getGameSync(id)!, maxRounds: rounds });
    const perSeat = new Map(seats.map((s) => [s.id, 0]));
    for (let step = 0; step < 5000; step++) {
      const s = service.getGameSync(id)!;
      if (s.phase === 'FINISHED') break;
      if (s.turnPhase === 'MOVING') { service.executeMove(id); continue; }
      if (s.turnPhase === 'RESOLVE_TILE') { service.resolveTile(id); continue; }
      if (s.turnPhase === 'MATH_DUEL' && s.duelState && !s.duelState.resolution) {
        for (const side of [s.duelState.challenger, s.duelState.owner]) {
          perSeat.set(side.playerId, perSeat.get(side.playerId)! + 1);
          byContext.MATH_DUEL++;
        }
        service.submitBotDuelAnswers(id, Date.now() + 600_000);
        continue;
      }
      if (s.currentChallenge) {
        const seat = s.players[s.currentPlayerIndex].id;
        perSeat.set(seat, perSeat.get(seat)! + 1);
        byContext[s.currentChallenge.context as GameContext]++;
      }
      if (!isBotControlled(s.players[s.currentPlayerIndex]) || !service.executeBotStep(id)) break;
    }
    counts.push(...perSeat.values());
    service.removeGame(id);
  }

  const total = Object.values(byContext).reduce((a, b) => a + b, 0) || 1;
  const sorted = [...counts].sort((a, b) => a - b);
  return {
    games, players: 4, rounds,
    perPlayer: {
      mean: counts.reduce((a, b) => a + b, 0) / counts.length,
      p10: percentile(sorted, 0.1), p50: percentile(sorted, 0.5), p90: percentile(sorted, 0.9),
    },
    share: {
      SMART_BUY: byContext.SMART_BUY / total, MATH_DUEL: byContext.MATH_DUEL / total,
      CHALLENGE_CARD: byContext.CHALLENGE_CARD / total, JAIL_ESCAPE: byContext.JAIL_ESCAPE / total,
    },
    counts: sorted,
  };
}
