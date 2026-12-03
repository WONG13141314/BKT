// Speed Duel in a study game: where each player's usual time starts, and what
// is saved with each duel answer for the analysis.
import { createGameService } from '../game.runtime';
import { classSpeedFactors, SHADOW_TIER_FACTOR } from '../engine/speed';
import type { AttemptRecord, ShadowSource } from '../game.persistence.types';
import type { StudySettings } from '../../study/study';

const study = (mode: StudySettings['mode']): StudySettings => ({ mode, groupCode: 'G01', groupSize: 3, session: 1, orderPosition: 1 });
const PUPIL_TIMES = [5_000, 7_000, 9_000];
const CLASSMATE: ShadowSource = {
  participantCode: 'P002',
  priors: { mastery: { Addition: 0.6 }, attempts: { Addition: 3 } },
  responseTimesMs: [10_000, 12_000, 14_000],
};
// Earlier pupils were twice as slow on medium questions as their training times suggested.
const SAMPLES = Array.from({ length: 40 }, () => ({ trainingTimesMs: [8_000], difficulty: 2 as const, timeLimitSeconds: 45, timeMs: 24_000 }));

function service(records: AttemptRecord[] = []) {
  return createGameService({ persistence: {
    loadMasteryPriorsAfterWrites: async () => new Map(),
    loadStudySnapshots: async () => new Map([
      ['pupil-1', { mastery: { Addition: 0.5 }, attempts: { Addition: 3 }, responseTimesMs: PUPIL_TIMES }],
      ['pupil-2', { mastery: { Addition: 0.5 }, attempts: { Addition: 3 }, responseTimesMs: [6_000] }],
    ]),
    loadShadowSources: async () => [CLASSMATE],
    loadSpeedSamples: async () => SAMPLES,
    newGameId: () => 'db-game',
    recordAttempt: (record) => { records.push(record); },
  } });
}

describe('Speed Duel in a study game', () => {
  it('a pupil starts from their own training median and the class factor', async () => {
    const state = await service().createGame('game_SOLO', [
      { id: 'pupil', playerId: 'pupil-1', name: 'Aina', color: '#6366f1', order: 0, participantCode: 'P001' },
      { id: 'bot', playerId: 'bot_1', name: 'Bot', color: '#000', order: 1, isBot: true },
    ], study('SOLO'));
    expect(state.duelRules).toBe('speed');
    const pupil = state.players.find((p) => p.id === 'pupil')!;
    expect(pupil.speedBase).toEqual({ trainingMedianMs: 7_000, tierFactor: classSpeedFactors(SAMPLES) });
    expect(pupil.speedBase!.tierFactor[2]).toBeGreaterThan(1.7);
  });

  it('a shadow bot starts from its classmate\'s training median with no class factor', async () => {
    const state = await service().createGame('game_SOLO', [
      { id: 'pupil', playerId: 'pupil-1', name: 'Aina', color: '#6366f1', order: 0, participantCode: 'P001' },
      { id: 'bot', playerId: 'bot_1', name: 'Bot', color: '#000', order: 1, isBot: true },
    ], study('SOLO'));
    const bot = state.players.find((p) => p.id === 'bot')!;
    expect(bot.speedBase).toEqual({ trainingMedianMs: 12_000, tierFactor: SHADOW_TIER_FACTOR });
  });

  it('free play has no starting point from training: the usual time starts at 40% of the limit', async () => {
    const state = await service().createGame('game_FREE', [
      { id: 'pupil', playerId: 'pupil-1', name: 'Aina', color: '#6366f1', order: 0 },
    ]);
    expect(state.players[0].speedBase).toBeUndefined();
    expect(state.duelRules).toBe('speed');
  });

  it('saves each duellist\'s usual time, speed, coins and result with their answer', async () => {
    const records: AttemptRecord[] = [];
    const games = service(records);
    await games.createGame('game_MULTI', [
      { id: 'a', playerId: 'pupil-1', name: 'Aina', color: '#6366f1', order: 0, participantCode: 'P001' },
      { id: 'b', playerId: 'pupil-2', name: 'Ben', color: '#f59e0b', order: 1, participantCode: 'P002' },
    ], study('MULTI'));
    const base = games.getGameSync('game_MULTI')!;
    games.replaceState('game_MULTI', {
      ...base,
      turnPhase: 'RESOLVE_TILE',
      players: base.players.map((p) => p.id === 'a' ? { ...p, position: 1 } : { ...p, properties: [1] }),
      properties: base.properties.map((p) => p.tileIndex === 1 ? { ...p, ownerId: 'b' } : p),
    });
    const landed = games.resolveTile('game_MULTI')!;
    const duel = landed.duelState!;
    expect(duel.speed).toBeDefined();
    const start = duel.challenger.challenge.startedAt;
    games.submitDuelAnswer('game_MULTI', 'a', duel.challenger.challenge.correctIndex, start + 2_000);
    games.submitDuelAnswer('game_MULTI', 'b', (duel.owner.challenge.correctIndex + 1) % 4, start + 30_000);

    const saved = records.filter((r) => r.challenge.context === 'MATH_DUEL');
    expect(saved).toHaveLength(2);
    const visitor = saved.find((r) => r.player.playerId === 'pupil-1')!;
    const owner = saved.find((r) => r.player.playerId === 'pupil-2')!;
    expect(visitor.speedDuel).toMatchObject({ usualMs: duel.speed!.challengerUsualMs, result: 'WON' });
    expect(visitor.speedDuel!.coins).toBeGreaterThan(0);
    expect(owner.speedDuel).toMatchObject({ usualMs: duel.speed!.ownerUsualMs, result: 'LOST', coins: 0 });
  });
});

describe('Speed Duel start in free play', () => {
  const HISTORY = [8_000, 10_000, 12_000, 9_000].map((timeMs) => ({ timeMs, timeLimitSeconds: 30 }));
  function freeService() {
    const loadSpeedHistory = jest.fn(async () => new Map([['returning', HISTORY]]));
    const games = createGameService({ persistence: {
      loadMasteryPriorsAfterWrites: async () => new Map(),
      loadSpeedHistory,
      newGameId: () => 'db-game',
      recordAttempt: () => {},
    } });
    return { games, loadSpeedHistory };
  }

  it('a returning player starts from their own past answers; a new player and a bot from the guess', async () => {
    const { games, loadSpeedHistory } = freeService();
    const state = await games.createGame('game_FREE2', [
      { id: 'a', playerId: 'returning', name: 'Aina', color: '#6366f1', order: 0 },
      { id: 'b', playerId: 'new', name: 'Ben', color: '#f59e0b', order: 1 },
      { id: 'c', playerId: 'bot_1', name: 'Bot', color: '#000', order: 2, isBot: true },
    ]);
    expect(loadSpeedHistory).toHaveBeenCalledWith(['returning', 'new']);
    const seat = (id: string) => state.players.find((p) => p.id === id)!;
    expect(seat('a').speedBase).toEqual({ trainingMedianMs: 9_500, tierFactor: { 1: 1, 2: 1, 3: 1 } });
    expect(seat('b').speedBase).toBeUndefined();
    expect(seat('c').speedBase).toBeUndefined();
  });

  it('a failed history lookup still starts the game, from the guess', async () => {
    const games = createGameService({ persistence: {
      loadMasteryPriorsAfterWrites: async () => new Map(),
      loadSpeedHistory: async () => { throw new Error('database unavailable'); },
      newGameId: () => 'db-game', recordAttempt: () => {},
    } });
    const state = await games.createGame('game_FAIL', [{ id: 'a', playerId: 'returning', name: 'Aina', color: '#6366f1', order: 0 }]);
    expect(state.players[0].speedBase).toBeUndefined();
    expect(state.duelRules).toBe('speed');
  });

  it('a study game never uses free-play history', async () => {
    const loadSpeedHistory = jest.fn(async () => new Map());
    const games = createGameService({ persistence: {
      loadMasteryPriorsAfterWrites: async () => new Map(),
      loadStudySnapshots: async () => new Map([['pupil-1', { mastery: {}, attempts: {}, responseTimesMs: PUPIL_TIMES }]]),
      loadSpeedHistory,
      newGameId: () => 'db-game', recordAttempt: () => {},
    } });
    const state = await games.createGame('game_S', [
      { id: 'p', playerId: 'pupil-1', name: 'Aina', color: '#6366f1', order: 0, participantCode: 'P001' },
    ], study('MULTI'));
    expect(loadSpeedHistory).not.toHaveBeenCalled();
    expect(state.players[0].speedBase!.trainingMedianMs).toBe(7_000);
  });
});
