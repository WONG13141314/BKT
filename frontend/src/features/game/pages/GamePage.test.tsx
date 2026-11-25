import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GamePage } from './GamePage';
import type { AnswerResult, GameState, MathChallenge, Player, PublicDuelState } from '../types/game.types';

const socket = vi.hoisted(() => ({ connected: true, on: vi.fn(), off: vi.fn(), emit: vi.fn(), timeout: vi.fn() }));
vi.mock('../../../shared/contexts/SocketContext', () => ({
  useSocket: () => ({ socket, isConnected: socket.connected, connectSocket: vi.fn(), disconnectSocket: vi.fn() }),
}));
vi.mock('../../auth/PlayerContext', () => ({ usePlayer: () => ({ player: { id: 'account-one' }, setPlayer: vi.fn() }) }));
vi.mock('../hooks/useGameAudio', () => ({ useGameAudio: () => ({ play: vi.fn(), playMovementStep: vi.fn() }) }));
vi.mock('../components/Board', () => ({ Board: ({ gameState, onMovementChange, onMovementComplete, onScenesReady }: {
  gameState: GameState; onMovementChange: (moving: boolean) => void; onMovementComplete: () => void; onScenesReady: () => void;
}) => <>
  <button data-phase={gameState.turnPhase} data-roll={gameState.diceRollId} onClick={onMovementComplete}>
    Finish board movement
  </button>
  <button onClick={() => onMovementChange(true)}>Start board movement</button>
  <button onClick={onScenesReady}>Draw board</button>
</> }));
vi.mock('../components/PlayerPanel', () => ({ PlayerPanel: () => null }));
vi.mock('../components/SpaceDetailsPanel', () => ({ SpaceDetailsPanel: () => null }));
vi.mock('../components/TurnIndicator', () => ({ TurnIndicator: () => null }));
vi.mock('../components/GameActionDock', () => ({ GameActionDock: () => null }));

const players = [
  { id: 'seat-one', playerId: 'account-one', name: 'Alex', position: 0, isBot: false },
  { id: 'seat-two', playerId: 'account-two', name: 'Sam', position: 0, isBot: true },
] as Player[];
const makeState = (turnPhase: GameState['turnPhase'] = 'SMART_BUY_CHALLENGE'): GameState => ({
  id: 'game_ONE', players, currentPlayerIndex: 0, phase: 'PLAYING', turnPhase,
  tiles: Array.from({ length: 20 }, (_, index) => ({ index, type: 'GO', name: 'Start' })), properties: [],
  pendingTileEvent: null, currentChallenge: null, diceRollId: 1, diceValues: [2, 3], diceCount: 2, round: 1, maxRounds: 12,
} as unknown as GameState);
const makeQuestion = (id: string, context: MathChallenge['context'] = 'SMART_BUY'): MathChallenge => ({
  id, context, options: ['4', '6', '7', '8'], timeLimit: 60, expiresAt: Date.now() + 60_000,
  questionData: { type: 'column', operation: '+', columns: ['tens', 'ones'], topCells: ['3', '?'],
    bottomCells: ['1', '6'], answerCells: ['5', '2'], hiddenRow: null },
});
const answer: AnswerResult = {
  isCorrect: true, correctAnswer: '6', reward: { type: 'DISCOUNT', value: 20, description: 'You earned a 20% discount.' },
  streakCount: 1, streakBroken: false, timedOut: false, assisted: false, feedback: 'Addition: 36 + 16 = 52.',
};
const makeDuel = (id: string): PublicDuelState => ({
  id, tileIndex: 1, tileName: 'Number Avenue', rentAmount: 40,
  challenger: { playerId: 'seat-one', hasAnswered: false, isCorrect: null },
  owner: { playerId: 'seat-two', hasAnswered: false, isCorrect: null }, resolution: null,
});
const resolution = { outcome: 'CHALLENGER_WINS' as const, rentPaid: 20, landlordBonus: 0,
  challengerCorrect: true, ownerCorrect: false, headline: 'Rent reduced to RM20.' };

function receive(event: string, data: unknown) {
  const handler = socket.on.mock.calls.find(([name]) => name === event)?.[1];
  if (!handler) throw new Error(`Missing handler: ${event}`);
  act(() => { handler(data); });
}
function mount() {
  return render(<MemoryRouter initialEntries={['/game?code=ONE']}><GamePage /></MemoryRouter>);
}

describe('live game question feedback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    socket.connected = true;
    socket.timeout.mockReturnValue(socket);
  });
  afterEach(() => vi.useRealTimers());

  it('reveals the table once drawn, reports it, and shows who goes first until the opening ends', () => {
    const { container } = mount();
    const opening = (ready: boolean) => ({ ...makeState('ROLL_PHASE'), diceRollId: 0, opening: { ready } });
    receive('game:state', { state: opening(false) });
    expect(container.querySelector('.game-page')).toHaveClass('game-page--revealing');
    expect(screen.queryByText('You go first')).not.toBeInTheDocument();
    expect(socket.emit).not.toHaveBeenCalledWith('game:board-ready', expect.anything());

    fireEvent.click(screen.getByRole('button', { name: 'Draw board' }));
    expect(container.querySelector('.game-page')).not.toHaveClass('game-page--revealing');
    expect(socket.emit).toHaveBeenCalledWith('game:board-ready', { gameId: 'game_ONE' });
    expect(screen.getByText('You go first')).toBeVisible();
    expect(screen.getByText("Waiting for everyone's board…")).toBeVisible();

    receive('game:state', { state: opening(true) });
    expect(screen.queryByText("Waiting for everyone's board…")).not.toBeInTheDocument();
    receive('game:state', { state: { ...opening(true), opening: null } });
    expect(screen.queryByText('You go first')).not.toBeInTheDocument();
  });

  it('shows one primary result with reward and worked maths, with no correctness toast', () => {
    const { container } = mount();
    receive('game:state', { state: makeState() });
    receive('game:challenge', { playerId: 'seat-one', challenge: makeQuestion('question-1') });
    receive('game:answer-result', { playerId: 'seat-one', challengeId: 'question-1', result: answer });
    receive('game:state', { state: makeState('END_TURN') });
    expect(screen.getByRole('heading', { name: 'Correct' })).toBeVisible();
    expect(screen.getAllByText(answer.reward.description)).toHaveLength(1);
    expect(screen.getAllByText(answer.feedback)).toHaveLength(1);
    expect(container.querySelector('.notification-toast')).toBeNull();
    expect(screen.queryByRole('button', { name: '6' })).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByRole('button', { name: 'Continue' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.queryByRole('heading', { name: 'Correct' })).not.toBeInTheDocument();
  });

  it('waits for Continue on a correct Math Escape before presenting its roll', () => {
    mount();
    receive('game:state', { state: makeState('JAIL_CHALLENGE') });
    receive('game:challenge', { playerId: 'seat-one', challenge: makeQuestion('escape-1', 'JAIL_ESCAPE') });
    receive('game:answer-result', { playerId: 'seat-one', challengeId: 'escape-1', result: {
      ...answer, reward: { type: 'JAIL_BREAK', value: 0, description: 'You escaped jail! Take your turn!' },
    } });
    receive('game:state', { state: { ...makeState('MOVING'), diceRollId: 2, diceValues: [4, 5] } });

    const board = screen.getByRole('button', { name: 'Finish board movement' });
    expect(screen.getByRole('heading', { name: 'Correct' })).toBeVisible();
    expect(board).toHaveAttribute('data-roll', '1');
    expect(board).toHaveAttribute('data-phase', 'JAIL_CHALLENGE');
    // The token has not moved, so no movement acknowledgement can be sent yet.
    fireEvent.click(board);
    expect(socket.emit).not.toHaveBeenCalledWith('game:movement-complete', expect.anything());

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(board).toHaveAttribute('data-roll', '2');
    expect(board).toHaveAttribute('data-phase', 'MOVING');
  });

  it('keeps private duel maths hidden until resolution and never lets an older result close the next duel', () => {
    const { container } = mount();
    receive('game:state', { state: makeState('MATH_DUEL') });
    const first = makeDuel('duel-1');
    receive('game:duel', { duel: first, myChallenge: makeQuestion('duel-question-1', 'MATH_DUEL') });
    fireEvent.click(screen.getByRole('button', { name: '6' }));
    receive('game:challenge', { playerId: 'seat-one', challenge: { ...makeQuestion('duel-question-1', 'MATH_DUEL'),
      hint: { content: 'Start here.', highlights: [] } } });
    expect(screen.queryByRole('button', { name: '6' })).not.toBeInTheDocument();
    expect(screen.getByText(/Your answer is in/)).toBeVisible();
    receive('game:answer-result', { playerId: 'seat-one', challengeId: 'duel-question-1', result: answer });
    expect(screen.queryByText(answer.feedback)).not.toBeInTheDocument();
    receive('game:duel-result', { duel: { ...first, resolution }, resolution });
    expect(screen.getByText(answer.feedback)).toBeVisible();
    expect(container.querySelector('.notification-toast')).toBeNull();

    act(() => vi.advanceTimersByTime(2000));
    const second = makeDuel('duel-2');
    receive('game:duel', { duel: second, myChallenge: makeQuestion('duel-question-2', 'MATH_DUEL') });
    expect(screen.getByRole('timer')).toHaveTextContent('60 seconds');
    act(() => vi.advanceTimersByTime(4500));
    expect(screen.getByRole('timer')).toHaveTextContent('56 seconds');
    receive('game:duel-result', { duel: { ...first, resolution }, resolution });
    expect(screen.getByRole('button', { name: 'Help me start' })).toBeVisible();
    expect(screen.queryByText(answer.feedback)).not.toBeInTheDocument();
  });

  it('shows a duel question at once while a slow screen is still moving the pawn', () => {
    mount();
    receive('game:state', { state: makeState('MATH_DUEL') });
    fireEvent.click(screen.getByRole('button', { name: 'Start board movement' }));

    // Watching only: the duel card waits for the board, as before.
    receive('game:duel', { duel: makeDuel('duel-watch'), myChallenge: null });
    expect(screen.queryByText('Math Duel')).not.toBeInTheDocument();

    // Answering: the question's clock is running, so it cannot wait.
    receive('game:duel', { duel: makeDuel('duel-mine'), myChallenge: makeQuestion('duel-question', 'MATH_DUEL') });
    expect(screen.getByRole('button', { name: '6' })).toBeVisible();
    expect(screen.getByRole('timer')).toBeVisible();
  });

  it('lets only the active player continue and sends the matching duel dismissal to the server', () => {
    mount();
    receive('game:state', { state: makeState('MATH_DUEL') });
    const duel = makeDuel('duel-1');
    receive('game:duel', { duel, myChallenge: null });
    receive('game:state', { state: makeState('END_TURN') });
    receive('game:duel-result', { duel: { ...duel, resolution }, resolution });

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(socket.emit).toHaveBeenCalledWith('game:duel-continue', { gameId: 'game_ONE', duelId: duel.id });
    expect(screen.queryByText('Math Duel')).not.toBeInTheDocument();
  });

  it('shows a bot duel without spectator controls and closes it when the active player continues', () => {
    mount();
    const botPlayers = [...players, { id: 'seat-three', playerId: 'account-three', name: 'May', isBot: true, position: 0 }] as Player[];
    receive('game:state', { state: { ...makeState('MATH_DUEL'), players: botPlayers, currentPlayerIndex: 1 } });
    const duel = { ...makeDuel('bot-duel'), challenger: { playerId: 'seat-two', hasAnswered: false, isCorrect: null },
      owner: { playerId: 'seat-three', hasAnswered: false, isCorrect: null } };
    receive('game:duel', { duel, myChallenge: null });
    expect(screen.getByText(/are answering a question/)).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();

    receive('game:state', { state: { ...makeState('END_TURN'), players: botPlayers, currentPlayerIndex: 1 } });
    receive('game:duel-result', { duel: { ...duel, resolution }, resolution });
    expect(screen.getByText(/pays? RM20 to /)).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    receive('game:duel-dismissed', { duelId: duel.id });
    expect(screen.queryByText('Math Duel')).not.toBeInTheDocument();
  });

  it('keeps a defending owner\'s private feedback visible without an inactive Continue button', () => {
    mount();
    receive('game:state', { state: { ...makeState('MATH_DUEL'), currentPlayerIndex: 1 } });
    const duel = { ...makeDuel('owner-duel'), challenger: { playerId: 'seat-two', hasAnswered: false, isCorrect: null },
      owner: { playerId: 'seat-one', hasAnswered: false, isCorrect: null } };
    receive('game:duel', { duel, myChallenge: makeQuestion('owner-question', 'MATH_DUEL') });
    fireEvent.click(screen.getByRole('button', { name: '6' }));
    receive('game:answer-result', { playerId: 'seat-one', challengeId: 'owner-question', result: answer });
    receive('game:state', { state: { ...makeState('END_TURN'), currentPlayerIndex: 1 } });
    receive('game:duel-result', { duel: { ...duel, resolution }, resolution });

    expect(screen.getByText(answer.feedback)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    receive('game:duel-dismissed', { duelId: duel.id });
    expect(screen.queryByText(answer.feedback)).not.toBeInTheDocument();
  });

  it('ignores an earlier duel dismissal when a new duel is open', () => {
    mount();
    receive('game:state', { state: makeState('MATH_DUEL') });
    receive('game:duel', { duel: makeDuel('duel-2'), myChallenge: makeQuestion('duel-question-2', 'MATH_DUEL') });
    receive('game:duel-dismissed', { duelId: 'duel-1' });
    expect(screen.getByRole('button', { name: '6' })).toBeEnabled();
  });

  it('clears the previous duel result when the next turn starts with jail decisions', () => {
    mount();
    receive('game:state', { state: makeState('MATH_DUEL') });
    const duel = makeDuel('duel-1');
    receive('game:duel', { duel, myChallenge: null });
    receive('game:duel-result', { duel: { ...duel, resolution }, resolution });
    expect(screen.getByText(/pays? RM20 to /)).toBeVisible();

    receive('game:state', { state: { ...makeState('JAIL_DECISION'), currentPlayerIndex: 1 } });
    expect(screen.queryByText('Math Duel')).not.toBeInTheDocument();
  });

  it('preserves a same-question hint deadline and starts the next question with its fresh deadline', () => {
    mount();
    receive('game:state', { state: makeState() });
    const first = makeQuestion('question-1');
    receive('game:challenge', { playerId: 'seat-one', challenge: first });
    act(() => vi.advanceTimersByTime(5000));
    receive('game:challenge', { playerId: 'seat-one', challenge: { ...first, hint: { content: 'Start with the ones.', highlights: [] } } });
    expect(screen.getByRole('timer')).toHaveTextContent('55 seconds');
    receive('game:challenge', { playerId: 'seat-one', challenge: makeQuestion('question-2') });
    expect(screen.getByRole('timer')).toHaveTextContent('60 seconds');
    receive('game:answer-result', { playerId: 'seat-one', challengeId: 'question-1', result: answer });
    expect(screen.getByRole('button', { name: '6' })).toBeEnabled();
    expect(screen.queryByRole('heading', { name: 'Correct' })).not.toBeInTheDocument();
  });

  it('acknowledges a bot turn movement from a seated viewer once per roll', () => {
    mount();
    receive('game:state', { state: { ...makeState('MOVING'), currentPlayerIndex: 1 } });
    fireEvent.click(screen.getByRole('button', { name: 'Finish board movement' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finish board movement' }));
    const acknowledgements = socket.emit.mock.calls.filter(([event]) => event === 'game:movement-complete');
    expect(acknowledgements).toHaveLength(1);
    expect(acknowledgements[0][1]).toEqual({ gameId: 'game_ONE', diceRollId: 1 });
  });

  it('lets a newly issued duel replace an earlier answer card without either hold closing it', () => {
    mount();
    receive('game:state', { state: makeState() });
    receive('game:challenge', { playerId: 'seat-one', challenge: makeQuestion('question-1') });
    receive('game:answer-result', { playerId: 'seat-one', challengeId: 'question-1', result: answer });
    expect(screen.getByRole('heading', { name: 'Correct' })).toBeVisible();
    act(() => vi.advanceTimersByTime(1000));
    receive('game:state', { state: makeState('MATH_DUEL') });
    receive('game:duel', { duel: makeDuel('duel-1'), myChallenge: makeQuestion('duel-question-1', 'MATH_DUEL') });
    expect(screen.queryByRole('heading', { name: 'Correct' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '6' })).toBeVisible();
    act(() => vi.advanceTimersByTime(6000));
    expect(screen.getByRole('button', { name: 'Help me start' })).toBeVisible();
  });

  it('clears stale feedback when recovery provides the next question before its private event', () => {
    mount();
    receive('game:state', { state: makeState() });
    receive('game:challenge', { playerId: 'seat-one', challenge: makeQuestion('question-1') });
    receive('game:answer-result', { playerId: 'seat-one', challengeId: 'question-1', result: answer });
    const next = makeQuestion('question-2');
    receive('game:state', { state: { ...makeState(), currentChallenge: next } });
    receive('game:challenge', { playerId: 'seat-one', challenge: next });
    expect(screen.queryByRole('heading', { name: 'Correct' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '6' })).toBeEnabled();
    act(() => vi.advanceTimersByTime(6000));
    expect(screen.getByRole('button', { name: 'Help me start' })).toBeVisible();
  });

  it('does not queue or lock an answer when disconnection races the click, then recovers the question', () => {
    mount();
    receive('game:state', { state: makeState() });
    const question = makeQuestion('question-1');
    receive('game:challenge', { playerId: 'seat-one', challenge: question });
    socket.connected = false;
    fireEvent.click(screen.getByRole('button', { name: '6' }));
    expect(socket.emit.mock.calls.filter(([event]) => event === 'game:smart-buy-answer')).toHaveLength(0);
    receive('game:state', { state: makeState() });
    // A brief drop shows nothing, then a small tag, then the full panel.
    expect(screen.queryByText('Reconnecting…')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '6' })).toBeDisabled();
    act(() => vi.advanceTimersByTime(2_000));
    expect(screen.getByText('Reconnecting…')).toBeVisible();
    expect(screen.queryByText('Your game will refresh when the connection returns.')).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(6_000));
    expect(screen.getByText('Your game will refresh when the connection returns.')).toBeVisible();
    socket.connected = true;
    receive('game:state', { state: makeState() });
    receive('game:challenge', { playerId: 'seat-one', challenge: question });
    expect(screen.queryByText('Reconnecting…')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '6' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '6' }));
    expect(socket.emit.mock.calls.filter(([event]) => event === 'game:smart-buy-answer')).toHaveLength(1);
  });

  it('restores an unanswered duel after a locally submitted packet is lost during disconnection', () => {
    mount();
    receive('game:state', { state: makeState('MATH_DUEL') });
    const duel = makeDuel('duel-1');
    const question = makeQuestion('duel-question-1', 'MATH_DUEL');
    receive('game:duel', { duel, myChallenge: question });
    fireEvent.click(screen.getByRole('button', { name: '6' }));
    expect(screen.getByText(/Your answer is in/)).toBeVisible();
    socket.connected = false;
    receive('game:state', { state: makeState('MATH_DUEL') });
    socket.connected = true;
    receive('connect', undefined);
    receive('game:state', { state: makeState('MATH_DUEL') });
    receive('game:duel', { duel, myChallenge: question });
    expect(screen.getByRole('button', { name: '6' })).toBeEnabled();
    expect(screen.getByRole('timer')).toHaveTextContent('60 seconds');
  });

  it('resets an unanswered normal question after recovery without resetting its deadline', () => {
    mount();
    receive('game:state', { state: makeState() });
    const question = makeQuestion('question-1');
    receive('game:challenge', { playerId: 'seat-one', challenge: question });
    fireEvent.click(screen.getByRole('button', { name: '6' }));
    expect(screen.getByRole('button', { name: '6' })).toBeDisabled();
    act(() => vi.advanceTimersByTime(5000));
    receive('connect', undefined);
    receive('game:state', { state: makeState() });
    receive('game:challenge', { playerId: 'seat-one', challenge: question });
    expect(screen.getByRole('button', { name: '6' })).toBeEnabled();
    expect(screen.getByRole('timer')).toHaveTextContent('55 seconds');
  });
});

describe('study game: feedback before results', () => {
  const scores = [
    { playerId: 'seat-one', playerName: 'Alex', color: '#6366f1', tokenType: 'top_hat', isBot: false, cash: 900,
      propertyValue: 0, levelUpValue: 0, netWorth: 900, totalCorrect: 3, totalQuestions: 5, rank: 1 },
    { playerId: 'seat-two', playerName: 'Sam', color: '#f59e0b', tokenType: 'race_car', isBot: true, cash: 500,
      propertyValue: 0, levelUpValue: 0, netWorth: 500, totalCorrect: 0, totalQuestions: 0, rank: 2 },
  ];
  const finish = (feedback?: unknown) => {
    receive('game:state', { state: { ...makeState('END_TURN'), phase: 'FINISHED' } });
    receive('game:finished', { scores, masteryReport: null, ...(feedback ? { feedback } : {}) });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    socket.connected = true;
    socket.timeout.mockReturnValue(socket);
  });

  it('shows the feedback screen first and keeps the results hidden', () => {
    mount();
    finish({ gameRef: 'db-game-1', skills: ['Addition'], askPreference: false });

    expect(screen.getByRole('heading', { name: /how was that game/i })).toBeInTheDocument();
    // No winner and no scores yet: the result must not colour the answers.
    expect(screen.queryByText(/wins/i)).not.toBeInTheDocument();
    expect(screen.queryByText('RM900')).not.toBeInTheDocument();
  });

  it('goes straight to the results in a normal game', () => {
    mount();
    finish();

    expect(screen.queryByRole('heading', { name: /how was that game/i })).not.toBeInTheDocument();
    expect(screen.getByText(/alex wins/i)).toBeInTheDocument();
  });

  it('goes straight to the results after a reload once the feedback was sent', () => {
    sessionStorage.setItem('mm.study-feedback:db-game-1', '1');
    mount();
    finish({ gameRef: 'db-game-1', skills: ['Addition'], askPreference: false });

    expect(screen.queryByRole('heading', { name: /how was that game/i })).not.toBeInTheDocument();
    expect(screen.getByText(/alex wins/i)).toBeInTheDocument();
  });
});
