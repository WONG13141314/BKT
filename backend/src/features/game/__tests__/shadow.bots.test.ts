// Shadow bots: in a single-player study game each bot copies one real
// group-mate, so the computer opponents are as strong and as quick as the
// classmates the pupil meets in the other mode.
import { createGameService } from '../game.runtime';
import { initializeGameState } from '../game.engine';
import { buildDuel } from '../engine/duel';
import { updatePlayerMastery, applyAnswerToPlayer } from '../engine/players';
import { botCorrectProbability, getBotActionDelay, shadowAnswerDelayMs, submitBotDuelAnswers, BOT_DUEL_THINK_MS } from '../bot.engine';
import { toPublicGameState } from '../game.public';
import { predictCorrectProbability } from '../../../bkt/bkt.engine';
import { getAdjustedParams } from '../../../bkt/bkt.selector';
import { BOARD_TILES } from '../board.config';
import { makePrivateChallenge } from '../../../test/game.fixtures';
import type { GameState, PlayerState } from '../game.types';
import type { ShadowSource } from '../game.persistence.types';
import type { StudySettings } from '../../study/study';

const CLASSMATE: ShadowSource = {
  participantCode: 'P002',
  priors: {
    mastery: { Addition: 0.9, Subtraction: 0.4, Multiplication: 0.2, Division: 0.1 },
    attempts: { Addition: 3, Subtraction: 3, Multiplication: 3, Division: 3 },
  },
  responseTimesMs: [8_000, 12_000, 20_000],
};

function shadowState(): GameState {
  return initializeGameState('game_SHADOW', [
    { id: 'pupil', playerId: 'pupil-1', name: 'Aina', color: '#6366f1', order: 0, participantCode: 'P001' },
    {
      id: 'bot', playerId: 'bot_1', name: 'Bot Ali', color: '#f59e0b', order: 1, isBot: true,
      masteryPriors: CLASSMATE.priors.mastery, attemptPriors: CLASSMATE.priors.attempts,
      shadow: { of: CLASSMATE.participantCode, responseTimesMs: CLASSMATE.responseTimesMs },
    },
  ]);
}

const shadowBot = (): PlayerState => shadowState().players[1];

describe('how a shadow bot answers', () => {
  it('answers correctly as often as the model predicts for its classmate', () => {
    const bot = shadowBot();
    for (const difficulty of [1, 2, 3] as const) {
      expect(botCorrectProbability(bot, { skillName: 'Addition', difficulty }))
        .toBeCloseTo(predictCorrectProbability(0.9, getAdjustedParams(difficulty)), 10);
    }
    // A weaker skill gives a lower chance, as it would for the classmate.
    expect(botCorrectProbability(bot, { skillName: 'Division', difficulty: 1 }))
      .toBeLessThan(botCorrectProbability(bot, { skillName: 'Addition', difficulty: 1 }));
  });

  it('leaves ordinary bots on their fixed setting', () => {
    const state = initializeGameState('game_PLAIN', [
      { id: 'b', playerId: 'bot_1', name: 'Bot', color: '#000', order: 0, isBot: true, botDifficulty: 'hard' },
    ]);
    expect(botCorrectProbability(state.players[0], { skillName: 'Addition', difficulty: 3 })).toBe(0.7);
  });

  it('takes one of its classmate’s training times, stretched for harder questions', () => {
    const bot = shadowBot();
    const times = CLASSMATE.responseTimesMs;
    const easy = shadowAnswerDelayMs(bot, makePrivateChallenge({ id: 'q-1', difficulty: 1, timeLimit: 30 }))!;
    expect(times).toContain(easy);
    // The same question always gets the same time, so a restored room waits as long as before.
    expect(shadowAnswerDelayMs(bot, makePrivateChallenge({ id: 'q-1', difficulty: 1, timeLimit: 30 }))).toBe(easy);
    expect(shadowAnswerDelayMs(bot, makePrivateChallenge({ id: 'q-1', difficulty: 2, timeLimit: 45 }))).toBe(easy * 1.5);
    expect(shadowAnswerDelayMs(bot, makePrivateChallenge({ id: 'q-1', difficulty: 3, timeLimit: 60 }))).toBe(easy * 2);
  });

  it('never takes longer than the time limit allows', () => {
    const slow = { ...shadowBot(), shadow: { of: 'P002', responseTimesMs: [29_500] } };
    expect(shadowAnswerDelayMs(slow, makePrivateChallenge({ difficulty: 3, timeLimit: 60 }))).toBe(59_000);
  });

  it('keeps the usual delay for an ordinary bot', () => {
    const state = initializeGameState('game_PLAIN', [
      { id: 'b', playerId: 'bot_1', name: 'Bot', color: '#000', order: 0, isBot: true },
    ]);
    expect(shadowAnswerDelayMs(state.players[0], makePrivateChallenge())).toBeNull();
    const asking = { ...state, turnPhase: 'SMART_BUY_CHALLENGE' as const, currentChallenge: makePrivateChallenge() };
    expect(getBotActionDelay(asking)).toBe(1_500);
  });

  it('waits its classmate’s time before answering an ordinary question', () => {
    const state = shadowState();
    const challenge = makePrivateChallenge({ id: 'q-7', difficulty: 2, timeLimit: 45 });
    const asking: GameState = { ...state, currentPlayerIndex: 1, turnPhase: 'SMART_BUY_CHALLENGE', currentChallenge: challenge };
    expect(getBotActionDelay(asking)).toBe(shadowAnswerDelayMs(state.players[1], challenge));
  });
});

describe('a shadow bot’s snapshot stays fixed', () => {
  it('does not learn from its answers', () => {
    const bot = shadowBot();
    const { newMastery, previousMastery } = updatePlayerMastery(bot, 'Division', true, 1);
    expect(newMastery).toBe(previousMastery);
    const patch = applyAnswerToPlayer(bot, 'Division', true, newMastery);
    expect(patch.masteryStates!.Division).toBe(0.1);
    expect(patch.skillAttempts!.Division).toBe(3);
    // Score and streak still count, as for any player.
    expect(patch.totalCorrect).toBe(1);
    expect(patch.streak).toBe(1);
  });
});

describe('shadow bots in a Math Duel', () => {
  function duelBetweenTwoBots(): GameState {
    const state = initializeGameState('game_DUEL', [
      { id: 'pupil', playerId: 'pupil-1', name: 'Aina', color: '#6366f1', order: 0 },
      { id: 'fast', playerId: 'bot_1', name: 'Bot A', color: '#000', order: 1, isBot: true,
        shadow: { of: 'P002', responseTimesMs: [5_000] } },
      { id: 'slow', playerId: 'bot_2', name: 'Bot B', color: '#111', order: 2, isBot: true,
        shadow: { of: 'P003', responseTimesMs: [20_000] } },
    ]);
    const tile = BOARD_TILES.find((t) => t.type === 'PROPERTY')!;
    const duel = buildDuel(state.players[1], state.players[2], tile, 60);
    return { ...state, currentPlayerIndex: 1, turnPhase: 'MATH_DUEL', duelState: duel };
  }

  it('lets each bot answer at its own classmate’s pace', () => {
    const state = duelBetweenTwoBots();
    const duel = state.duelState!;
    const fastDue = duel.challenger.challenge.startedAt + shadowAnswerDelayMs(state.players[1], duel.challenger.challenge)!;
    const slowDue = duel.owner.challenge.startedAt + shadowAnswerDelayMs(state.players[2], duel.owner.challenge)!;
    expect(fastDue).toBeLessThan(slowDue);

    // Before either is due, nobody answers.
    expect(submitBotDuelAnswers(state, fastDue - 1)).toBe(state);
    // The quicker bot answers first; the slower one is still thinking.
    const first = submitBotDuelAnswers(state, fastDue);
    expect(first.duelState!.challenger.selectedIndex).not.toBeNull();
    expect(first.duelState!.owner.selectedIndex).toBeNull();
    const both = submitBotDuelAnswers(first, slowDue);
    expect(both.duelState!.owner.selectedIndex).not.toBeNull();
  });

  it('keeps ordinary bots answering together when the timer fires', () => {
    const state = initializeGameState('game_DUEL2', [
      { id: 'a', playerId: 'bot_1', name: 'A', color: '#000', order: 0, isBot: true },
      { id: 'b', playerId: 'bot_2', name: 'B', color: '#111', order: 1, isBot: true },
    ]);
    const tile = BOARD_TILES.find((t) => t.type === 'PROPERTY')!;
    const duelState = buildDuel(state.players[0], state.players[1], tile, 60);
    const next = submitBotDuelAnswers({ ...state, turnPhase: 'MATH_DUEL', duelState }, 0);
    expect(next.duelState!.challenger.selectedIndex).not.toBeNull();
    expect(next.duelState!.owner.selectedIndex).not.toBeNull();
    expect(BOT_DUEL_THINK_MS).toBe(2_200);
  });
});

it('never tells a browser which classmate a bot copies', () => {
  const published = JSON.stringify(toPublicGameState(shadowState()));
  expect(published).not.toContain('P002');
  expect(published).not.toContain('shadow');
});

describe('starting a single-player study game', () => {
  const study = (overrides: Partial<StudySettings> = {}): StudySettings => ({
    mode: 'SOLO', groupCode: 'G01', groupSize: 3, session: 1, orderPosition: 1, ...overrides,
  });
  const SEATS = [
    { id: 'pupil', playerId: 'pupil-1', name: 'Aina', color: '#6366f1', order: 0, participantCode: 'P001' },
    { id: 'bot-b', playerId: 'bot_2', name: 'Bot B', color: '#111', order: 2, isBot: true },
    { id: 'bot-a', playerId: 'bot_1', name: 'Bot A', color: '#000', order: 1, isBot: true },
  ];
  const OTHER: ShadowSource = { ...CLASSMATE, participantCode: 'P003', priors: { mastery: { Addition: 0.3 }, attempts: { Addition: 3 } } };
  const pupilSnapshot = { mastery: { Addition: 0.5 }, attempts: { Addition: 3 } };

  function service(sources: ShadowSource[]) {
    const loadShadowSources = jest.fn(async () => sources);
    const games = createGameService({ persistence: {
      loadMasteryPriorsAfterWrites: async () => new Map(),
      loadStudySnapshots: async () => new Map([['pupil-1', pupilSnapshot]]),
      loadShadowSources,
      newGameId: () => 'db-game', recordAttempt: () => {},
    } });
    return { games, loadShadowSources };
  }

  it('gives each bot, in seat order, one group-mate to copy', async () => {
    const { games, loadShadowSources } = service([CLASSMATE, OTHER]);
    const state = await games.createGame('game_SOLO', SEATS, study());

    expect(loadShadowSources).toHaveBeenCalledWith('G01', ['pupil-1']);
    const botA = state.players.find((p) => p.id === 'bot-a')!;
    const botB = state.players.find((p) => p.id === 'bot-b')!;
    expect(botA.shadow?.of).toBe('P002');
    expect(botB.shadow?.of).toBe('P003');
    // Each bot starts from its classmate's training snapshot.
    expect(botA.masteryStates.Addition).toBe(0.9);
    expect(botB.masteryStates.Addition).toBe(0.3);
    expect(botA.skillAttempts.Addition).toBe(3);
    // The pupil still starts from their own snapshot.
    expect(state.players.find((p) => p.id === 'pupil')!.masteryStates.Addition).toBe(0.5);
  });

  it('leaves a bot ordinary if a classmate has no snapshot', async () => {
    const { games } = service([CLASSMATE]);
    const state = await games.createGame('game_SOLO2', SEATS, study());
    expect(state.players.find((p) => p.id === 'bot-a')!.shadow?.of).toBe('P002');
    expect(state.players.find((p) => p.id === 'bot-b')!.shadow).toBeUndefined();
  });

  it('uses no shadow bots outside single-player study games', async () => {
    const { games, loadShadowSources } = service([CLASSMATE]);
    await games.createGame('game_PLAIN', [SEATS[0], SEATS[2]]);
    expect(loadShadowSources).not.toHaveBeenCalled();
  });
});
