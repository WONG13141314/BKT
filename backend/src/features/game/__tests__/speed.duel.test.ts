// Speed Duel: speed counts against each player's own usual time.
//
// These cover the rules the players see (who wins, the coins), that a study
// game saved before it keeps the classic duel, and how a usual time is learnt.

import { initializeGameState, processSmartBuyAnswer, resolveDuel, resolveTileEvent, startSmartBuyChallenge, submitDuelAnswer } from '../game.engine';
import { selectChallenge } from '../../../bkt/bkt.selector';
import { DUEL_DRAW_RENT_RATIO, LANDLORD_BONUS, SPEED_COIN_MAX } from '../game.constants';
import { classSpeedFactors, duelSpeedResult, rememberAnswerSpeed, speedBaseFor, speedBaseFromHistory, usualAnswerMs } from '../engine/speed';
import { speedDuelBotDelayMs } from '../bot.engine';
import type { DuelSide, DuelState, GameState, PlayerState } from '../game.types';
import type { StudySettings } from '../../study/study';

const PLAYERS = [
  { id: 'p1', playerId: 'u1', name: 'Visitor', color: '#6366f1', order: 0 },
  { id: 'p2', playerId: 'u2', name: 'Owner', color: '#f59e0b', order: 1 },
];
const STUDY: StudySettings = { mode: 'MULTI', groupCode: 'G01', groupSize: 3, session: 1, orderPosition: 1 };
const RENT = 60;

/** A duel whose two questions both appeared at time 0, each side with this usual time. */
function speedDuel(usualMs: { challenger: number; owner: number }): GameState {
  const base = initializeGameState('game_SPEED', PLAYERS);
  const side = (playerId: string): DuelSide => ({
    playerId,
    challenge: { ...selectChallenge({ masteryStates: {}, context: 'MATH_DUEL', consecutiveFailures: {}, forceSkill: 'Addition' }), startedAt: 0 },
    selectedIndex: null, isCorrect: null, timeMs: null, previousMastery: null, newMastery: null,
  });
  const duel: DuelState = {
    tileIndex: 3, tileName: 'Tambah Alley', rentAmount: RENT,
    challenger: side('p1'), owner: side('p2'), startedAt: 0, resolution: null,
    speed: { challengerUsualMs: usualMs.challenger, ownerUsualMs: usualMs.owner },
  };
  return { ...base, turnPhase: 'MATH_DUEL', duelState: duel };
}

/** Answer as one side at `atMs` after the question appeared. */
function answer(state: GameState, who: 'challenger' | 'owner', correct: boolean, atMs: number): GameState {
  const side = state.duelState![who];
  const index = correct ? side.challenge.correctIndex : (side.challenge.correctIndex + 1) % side.challenge.options.length;
  return submitDuelAnswer(state, side.playerId, index, atMs);
}

function settle(state: GameState) {
  const before = state.players.map((p) => p.money);
  const { newState, resolution } = resolveDuel(state);
  return { resolution, change: newState.players.map((p, i) => p.money - before[i]), state: newState };
}

describe('which games use the Speed Duel', () => {
  it('every new game does, free play and study alike', () => {
    expect(initializeGameState('game_FREE', PLAYERS).duelRules).toBe('speed');
    expect(initializeGameState('game_STUDY', PLAYERS, undefined, STUDY).duelRules).toBe('speed');
  });

  it('a game saved before Speed Duel keeps the classic duel: no usual times, no coins, half rent when both are right', () => {
    const { duelRules: _old, ...base } = initializeGameState('game_OLD', PLAYERS, undefined, STUDY);
    const landed = resolveTileEvent({
      ...base,
      players: base.players.map((p, i) => i === 0 ? { ...p, position: 1 } : { ...p, properties: [1] }),
      properties: base.properties.map((p) => p.tileIndex === 1 ? { ...p, ownerId: 'p2' } : p),
    });
    expect(landed.duelState!.speed).toBeUndefined();
    const start = landed.duelState!.challenger.challenge.startedAt;
    let state = answer(landed, 'challenger', true, start + 1_000);
    state = answer(state, 'owner', true, start + 20_000);
    const { resolution, change } = settle(state);
    expect(resolution.outcome).toBe('DRAW_BOTH');
    expect(resolution.speed).toBeUndefined();
    expect(resolution.decidedBySpeed).toBeUndefined();
    const rent = landed.duelState!.rentAmount;
    expect(change).toEqual([-Math.floor(rent * DUEL_DRAW_RENT_RATIO), Math.floor(rent * DUEL_DRAW_RENT_RATIO) + LANDLORD_BONUS]);
  });

  it('a free-play landing on owned property starts a Speed Duel with both usual times', () => {
    const base = initializeGameState('game_FREE', PLAYERS);
    const landed = resolveTileEvent({
      ...base,
      players: base.players.map((p, i) => i === 0 ? { ...p, position: 1 } : { ...p, properties: [1] }),
      properties: base.properties.map((p) => p.tileIndex === 1 ? { ...p, ownerId: 'p2' } : p),
    });
    const duel = landed.duelState!;
    expect(duel.speed).toEqual({
      challengerUsualMs: usualAnswerMs(landed.players[0], duel.challenger.challenge),
      ownerUsualMs: usualAnswerMs(landed.players[1], duel.owner.challenge),
    });
  });
});

describe('Speed Duel coins', () => {
  it('right: all the coins at once, half at the usual time, none at twice it', () => {
    expect(duelSpeedResult({ isCorrect: true, timedOut: false, timeMs: 0 }, 10_000)).toEqual({ ratio: 0, coins: SPEED_COIN_MAX });
    expect(duelSpeedResult({ isCorrect: true, timedOut: false, timeMs: 10_000 }, 10_000).coins).toBe(SPEED_COIN_MAX / 2);
    expect(duelSpeedResult({ isCorrect: true, timedOut: false, timeMs: 20_000 }, 10_000).coins).toBe(0);
    expect(duelSpeedResult({ isCorrect: true, timedOut: false, timeMs: 29_000 }, 10_000).coins).toBe(0);
  });

  it('wrong: only a rushed answer (quicker than usual) loses coins', () => {
    expect(duelSpeedResult({ isCorrect: false, timedOut: false, timeMs: 3_000 }, 10_000).coins).toBe(-21);
    expect(duelSpeedResult({ isCorrect: false, timedOut: false, timeMs: 10_000 }, 10_000).coins).toBe(0);
    expect(duelSpeedResult({ isCorrect: false, timedOut: false, timeMs: 18_000 }, 10_000).coins).toBe(0);
  });

  it('out of time: no coins either way', () => {
    expect(duelSpeedResult({ isCorrect: false, timedOut: true, timeMs: 30_000 }, 10_000)).toEqual({ ratio: null, coins: 0 });
  });
});

describe('Speed Duel result', () => {
  it('both right: the one who beat their own usual time by more wins, even if slower on the clock', () => {
    // The visitor is a quick player (usual 6 s) who took 5 s; the owner usually takes 20 s and took 8 s.
    let state = speedDuel({ challenger: 6_000, owner: 20_000 });
    state = answer(state, 'challenger', true, 5_000);
    state = answer(state, 'owner', true, 8_000);
    const { resolution, change } = settle(state);
    expect(resolution.outcome).toBe('OWNER_WINS');
    expect(resolution.decidedBySpeed).toBe(true);
    const visitorCoins = resolution.speed!.challenger.coins;
    const ownerCoins = resolution.speed!.owner.coins;
    expect(change).toEqual([-RENT + visitorCoins, RENT + LANDLORD_BONUS + ownerCoins]);
  });

  it('both right and the visitor beat their usual by more: no rent', () => {
    let state = speedDuel({ challenger: 10_000, owner: 10_000 });
    state = answer(state, 'challenger', true, 4_000);
    state = answer(state, 'owner', true, 9_000);
    const { resolution, change } = settle(state);
    expect(resolution.outcome).toBe('CHALLENGER_WINS');
    expect(resolution.rentPaid).toBe(0);
    expect(change).toEqual([resolution.speed!.challenger.coins, LANDLORD_BONUS + resolution.speed!.owner.coins]);
  });

  it('a dead heat against their usual times is still half rent', () => {
    let state = speedDuel({ challenger: 10_000, owner: 20_000 });
    state = answer(state, 'challenger', true, 5_000);
    state = answer(state, 'owner', true, 10_000);
    const { resolution } = settle(state);
    expect(resolution.outcome).toBe('DRAW_BOTH');
    expect(resolution.decidedBySpeed).toBeUndefined();
    expect(resolution.rentPaid).toBe(Math.floor(RENT * DUEL_DRAW_RENT_RATIO));
  });

  it('one right: the right one wins, as in the classic duel, and a slow wrong answer costs no coins', () => {
    let state = speedDuel({ challenger: 10_000, owner: 10_000 });
    state = answer(state, 'challenger', false, 15_000);
    state = answer(state, 'owner', true, 2_000);
    const { resolution, change } = settle(state);
    expect(resolution.outcome).toBe('OWNER_WINS');
    expect(resolution.speed!.challenger.coins).toBe(0);
    expect(change[0]).toBe(-RENT);
  });

  it('a Rent Shield still blocks the rent, and the coins are paid anyway', () => {
    let state = speedDuel({ challenger: 10_000, owner: 10_000 });
    state = { ...state, players: state.players.map((p, i) => i === 0 ? { ...p, hasRentShield: true } : p) };
    state = answer(state, 'challenger', false, 2_000);
    state = answer(state, 'owner', true, 5_000);
    const { resolution, change, state: after } = settle(state);
    expect(resolution.shieldBlocked).toBe(RENT);
    expect(change[0]).toBe(resolution.speed!.challenger.coins);
    expect(resolution.speed!.challenger.coins).toBeLessThan(0);
    expect(after.players[0].hasRentShield).toBe(false);
  });

  it('each duellist learns from their own duel answer', () => {
    let state = speedDuel({ challenger: 10_000, owner: 10_000 });
    state = answer(state, 'challenger', true, 4_000);
    state = answer(state, 'owner', true, 9_000);
    const { state: after } = settle(state);
    expect(after.players.map((p) => p.speedAnswers)).toEqual([1, 1]);
  });
});

describe('usual time', () => {
  const learner = { isBot: false } as PlayerState;
  const easy = { timeLimit: 30, difficulty: 1 as const };
  const hard = { timeLimit: 60, difficulty: 3 as const };

  it('free play: starts at 40% of the time limit', () => {
    expect(usualAnswerMs(learner, easy)).toBe(12_000);
    expect(usualAnswerMs(learner, hard)).toBe(24_000);
  });

  it('moves towards the player\'s own pace, a little per answer', () => {
    let player = learner;
    for (let i = 0; i < 6; i++) player = { ...player, ...rememberAnswerSpeed(player, { timeMs: 6_000, question: easy, timedOut: false, hinted: false }) };
    const usual = usualAnswerMs(player, easy);
    expect(usual).toBeLessThan(12_000);
    expect(usual).toBeGreaterThan(6_000);
    // The same pace carries over to a harder question's longer limit.
    expect(Math.abs(usualAnswerMs(player, hard) - usual * 2)).toBeLessThanOrEqual(2);
  });

  it('ignores bots, hinted answers and timeouts', () => {
    const one = { timeMs: 6_000, question: easy, timedOut: false, hinted: false };
    expect(rememberAnswerSpeed({ isBot: true } as PlayerState, one)).toEqual({});
    expect(rememberAnswerSpeed(learner, { ...one, hinted: true })).toEqual({});
    expect(rememberAnswerSpeed(learner, { ...one, timedOut: true })).toEqual({});
  });

  it('study pupil: starts from their own training median, scaled to the limit, times the class factor', () => {
    const pupil = { isBot: false, speedBase: speedBaseFor([4_000, 9_000, 6_000, 8_000], { 1: 1, 2: 1.5, 3: 1.2 }) } as PlayerState;
    expect(pupil.speedBase!.trainingMedianMs).toBe(7_000);
    expect(usualAnswerMs(pupil, easy)).toBe(7_000);
    expect(usualAnswerMs(pupil, { timeLimit: 45, difficulty: 2 })).toBe(Math.round(7_000 * 1.5 * 1.5));
    expect(usualAnswerMs(pupil, hard)).toBe(Math.round(7_000 * 2 * 1.2));
    // An answer exactly at that usual time changes nothing.
    const after = { ...pupil, ...rememberAnswerSpeed(pupil, { timeMs: 7_000, question: easy, timedOut: false, hinted: false }) };
    expect(usualAnswerMs(after, easy)).toBe(7_000);
  });

  it('a brand-new free-play player (no starting point) learns their pace faster than a study pupil', () => {
    const answer = { timeMs: 6_000, question: easy, timedOut: false, hinted: false };
    const fresh = { ...learner, ...rememberAnswerSpeed(learner, answer) };
    const pupil = { isBot: false, speedBase: speedBaseFor([12_000], { 1: 1, 2: 1, 3: 1 }) } as PlayerState;
    const trained = { ...pupil, ...rememberAnswerSpeed(pupil, answer) };
    // Both started at 12 s and answered in 6 s once.
    expect(usualAnswerMs(fresh, easy)).toBe(Math.round(12_000 * Math.pow(0.5, 1 / 2)));
    expect(usualAnswerMs(trained, easy)).toBe(Math.round(12_000 * Math.pow(0.5, 1 / 4)));
  });

  it('free play: a returning player starts from their recent answers, scaled to an easy question', () => {
    const base = speedBaseFromHistory([
      { timeMs: 8_000, timeLimitSeconds: 30 }, { timeMs: 15_000, timeLimitSeconds: 45 }, { timeMs: 24_000, timeLimitSeconds: 60 },
    ]);
    // 8 s, 15 s x 30/45 = 10 s, 24 s x 30/60 = 12 s: the median is 10 s.
    expect(base).toEqual({ trainingMedianMs: 10_000, tierFactor: { 1: 1, 2: 1, 3: 1 } });
    expect(usualAnswerMs({ isBot: false, speedBase: base } as PlayerState, hard)).toBe(20_000);
  });

  it('free play: fewer than 3 past answers keeps the 40% guess', () => {
    expect(speedBaseFromHistory([{ timeMs: 8_000, timeLimitSeconds: 30 }, { timeMs: 9_000, timeLimitSeconds: 30 }])).toBeUndefined();
    expect(speedBaseFromHistory(undefined)).toBeUndefined();
  });

  it('no training times: falls back to the free-play start', () => {
    expect(speedBaseFor([], { 1: 1, 2: 1, 3: 1 })).toBeUndefined();
    expect(speedBaseFor(undefined, { 1: 1, 2: 1, 3: 1 })).toBeUndefined();
  });

  it('is learnt from every answer in a game, study games included', () => {
    const answerBuyQuestion = (study?: StudySettings) => {
      const base = initializeGameState('game_BUY', PLAYERS, undefined, study);
      const offered = startSmartBuyChallenge(resolveTileEvent({
        ...base, players: base.players.map((p, i) => i === 0 ? { ...p, position: 1 } : p),
      }));
      const challenge = { ...offered.currentChallenge!, startedAt: 0 };
      return processSmartBuyAnswer({ ...offered, currentChallenge: challenge }, challenge.correctIndex, 5_000);
    };
    expect(answerBuyQuestion().newState.players[0].speedAnswers).toBe(1);
    expect(answerBuyQuestion(STUDY).newState.players[0].speedAnswers).toBe(1);
  });
});

describe('class factor (study games)', () => {
  const sample = (difficulty: 1 | 2 | 3, timeMs: number) => ({
    trainingTimesMs: [10_000, 10_000, 10_000], difficulty, timeLimitSeconds: ({ 1: 30, 2: 45, 3: 60 } as const)[difficulty], timeMs,
  });

  it('is 1 on every tier with no data', () => {
    expect(classSpeedFactors([])).toEqual({ 1: 1, 2: 1, 3: 1 });
  });

  it('learns how much slower pupils really are on a tier, shrunk while data is thin', () => {
    // Medium questions: the training scale predicts 15 s; these pupils took 30 s (twice as slow).
    const few = classSpeedFactors([sample(2, 30_000)]);
    const many = classSpeedFactors(Array.from({ length: 200 }, () => sample(2, 30_000)));
    expect(few[2]).toBeGreaterThan(1);
    expect(few[2]).toBeLessThan(1.3);
    expect(many[2]).toBeGreaterThan(1.9);
    expect(many[2]).toBeLessThanOrEqual(2);
    expect(many[1]).toBe(1);
    expect(many[3]).toBe(1);
  });

  it('skips samples with no training times', () => {
    expect(classSpeedFactors([{ ...sample(1, 5_000), trainingTimesMs: [] }])).toEqual({ 1: 1, 2: 1, 3: 1 });
  });
});

describe('bots in a Speed Duel', () => {
  it('take between half and one and a half times their usual time, the same each time for one question', () => {
    const challenge = { id: 'q-1', timeLimit: 30 };
    const delay = speedDuelBotDelayMs(12_000, challenge);
    expect(delay).toBeGreaterThanOrEqual(6_000);
    expect(delay).toBeLessThan(18_000);
    expect(speedDuelBotDelayMs(12_000, challenge)).toBe(delay);
    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      const d = speedDuelBotDelayMs(25_000, { id, timeLimit: 30 });
      expect(d).toBeLessThanOrEqual(29_000);
    }
  });
});
