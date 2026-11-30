import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../shared/utils/api';
import type { MathChallenge } from '../../game/types/game.types';
import type { PublicPlayer } from '../../auth/types/auth.types';
import { StudyEntryPage } from './StudyEntryPage';
import { TRAINING_INTRO_KEY, TrainingPage } from './TrainingPage';
import { StudySessionPage } from './StudySessionPage';
import { studyService, type TrainingView } from '../study.service';
import { authService } from '../../auth/services/auth.service';

const participant: PublicPlayer = {
  id: 'pupil-1', displayName: 'P012', avatar: 'tophat', role: 'PLAYER', isClaimed: false,
  username: null, participantCode: 'P012', yearGroup: 5,
};

const socketContext = vi.hoisted(() => ({ connectSocket: vi.fn() }));
vi.mock('../../../shared/contexts/SocketContext', () => ({ useSocket: () => socketContext }));

const playerContext = vi.hoisted(() => ({
  player: null as PublicPlayer | null, isRestoring: false, setPlayer: vi.fn(), signOut: vi.fn(),
}));
vi.mock('../../auth/PlayerContext', () => ({ usePlayer: () => playerContext }));

function question(id: string, expiresIn = 30_000): MathChallenge {
  return {
    id, context: 'WARMUP', timeLimit: 30, expiresAt: Date.now() + expiresIn, serverNow: Date.now(),
    options: ['498', '488', '598', '398'],
    questionData: {
      type: 'column', operation: '+', columns: ['hundreds', 'tens', 'ones'],
      topCells: ['3', '4', '2'], bottomCells: ['1', '5', '6'], answerCells: ['?'], hiddenRow: 'answer',
    },
  };
}

const view = (done: number, shown: MathChallenge | null): TrainingView => ({
  total: 12, done, complete: done >= 12, question: shown,
});

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<p>Normal game</p>} />
        <Route path="/study" element={<StudyEntryPage />} />
        <Route path="/study/training" element={<TrainingPage />} />
        <Route path="/study/session" element={<StudySessionPage />} />
        <Route path="/lobby" element={<p>Lobby</p>} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  sessionStorage.clear();
  playerContext.player = null;
  playerContext.setPlayer.mockReset();
  playerContext.signOut.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('study card sign-in', () => {
  it('signs in with the card, keeps the typed name in the browser, and opens the training round', async () => {
    const signIn = vi.spyOn(authService, 'participantSignIn').mockResolvedValue(participant);
    vi.spyOn(studyService, 'getStep').mockResolvedValue({ step: 'TRAINING' });
    vi.spyOn(studyService, 'showTraining').mockResolvedValue(view(0, question('q1')));
    playerContext.setPlayer.mockImplementation((next: PublicPlayer) => { playerContext.player = next; });
    renderAt('/study');

    fireEvent.change(screen.getByLabelText(/card code/i), { target: { value: 'p012' } });
    fireEvent.change(screen.getByLabelText(/4 letters/i), { target: { value: 'k7qd' } });
    fireEvent.change(screen.getByLabelText(/your name/i), { target: { value: '  Aina  ' } });
    fireEvent.click(screen.getByRole('button', { name: /start/i }));

    await waitFor(() => expect(signIn).toHaveBeenCalledWith('P012', 'K7QD'));
    expect(await screen.findByRole('heading', { name: /training round/i })).toBeInTheDocument();
    // The name is for the screen: it stays here and is never part of the sign-in.
    expect(studyService.getScreenName()).toBe('Aina');
    expect(playerContext.setPlayer).toHaveBeenCalledWith(participant);
  });

  it('says the name is not saved and asks for one before signing in', async () => {
    const signIn = vi.spyOn(authService, 'participantSignIn');
    renderAt('/study');

    expect(screen.getByText(/shown on screen only\. it is not saved/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/card code/i), { target: { value: 'P012' } });
    fireEvent.change(screen.getByLabelText(/4 letters/i), { target: { value: 'K7QD' } });
    fireEvent.click(screen.getByRole('button', { name: /start/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Please type your name.');
    expect(signIn).not.toHaveBeenCalled();
  });

  it('shows the server’s message when the card is wrong', async () => {
    vi.spyOn(authService, 'participantSignIn')
      .mockRejectedValue(new ApiError('Check the code and letters on your card', 401));
    renderAt('/study');

    fireEvent.change(screen.getByLabelText(/card code/i), { target: { value: 'P012' } });
    fireEvent.change(screen.getByLabelText(/4 letters/i), { target: { value: 'ZZZZ' } });
    fireEvent.change(screen.getByLabelText(/your name/i), { target: { value: 'Aina' } });
    fireEvent.click(screen.getByRole('button', { name: /start/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Check the code and letters on your card');
    expect(screen.queryByRole('heading', { name: /training round/i })).not.toBeInTheDocument();
  });

  it('lets a signed-in pupil carry on or use another card', () => {
    playerContext.player = participant;
    renderAt('/study');

    expect(screen.getByText('P012')).toBeInTheDocument();
    expect(screen.queryByLabelText(/card code/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /use another card/i }));
    expect(playerContext.signOut).toHaveBeenCalled();
  });

  it('keeps a pupil on the study page: there is no way off it into normal play', () => {
    renderAt('/study');
    expect(screen.queryByRole('button', { name: /i have no card/i })).not.toBeInTheDocument();
  });
});

describe('training round', () => {
  beforeEach(() => {
    playerContext.player = participant;
    studyService.setScreenName('Aina');
    // The intro is tested on its own below; these tests start at the questions.
    sessionStorage.setItem(TRAINING_INTRO_KEY, participant.participantCode!);
  });

  it('explains the round first, and asks for no question until the pupil taps Start', async () => {
    sessionStorage.removeItem(TRAINING_INTRO_KEY);
    const show = vi.spyOn(studyService, 'showTraining').mockResolvedValue(view(0, question('q1')));
    renderAt('/study/training');

    expect(screen.getByText(/12 quick questions/i)).toBeInTheDocument();
    expect(show).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /start/i }));
    expect(await screen.findByText('Question 1 of 12')).toBeInTheDocument();
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('sends anyone without a study card to the sign-in', () => {
    playerContext.player = { ...participant, participantCode: null };
    const show = vi.spyOn(studyService, 'showTraining');
    renderAt('/study/training');

    expect(screen.getByLabelText(/card code/i)).toBeInTheDocument();
    expect(show).not.toHaveBeenCalled();
  });

  it('shows one question with its number, four choices and no help button', async () => {
    vi.spyOn(studyService, 'showTraining').mockResolvedValue(view(2, question('q3')));
    renderAt('/study/training');

    expect(await screen.findByText('Question 3 of 12')).toBeInTheDocument();
    for (const option of ['498', '488', '598', '398']) {
      expect(screen.getByRole('button', { name: option })).toBeEnabled();
    }
    expect(screen.queryByRole('button', { name: /help me start/i })).not.toBeInTheDocument();
  });

  it('shows whether the answer was right, then waits for the pupil before the next question', async () => {
    const show = vi.spyOn(studyService, 'showTraining')
      .mockResolvedValueOnce(view(0, question('q1')))
      .mockResolvedValueOnce(view(1, { ...question('q2'), options: ['11', '21', '31', '41'] }));
    const answer = vi.spyOn(studyService, 'answerTraining').mockResolvedValue({
      ...view(1, null), result: { isCorrect: true, timedOut: false, correctAnswer: '498' },
    });
    renderAt('/study/training');

    fireEvent.click(await screen.findByRole('button', { name: '498' }));

    expect(await screen.findByRole('heading', { name: 'Correct' })).toBeInTheDocument();
    expect(answer).toHaveBeenCalledWith('q1', 0);
    // Still the first question: the next one has not been asked for.
    expect(screen.getByText('Question 1 of 12')).toBeInTheDocument();
    expect(show).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /next question/i }));

    expect(await screen.findByText('Question 2 of 12')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '21' })).toBeEnabled();
    expect(screen.queryByRole('heading', { name: 'Correct' })).not.toBeInTheDocument();
  });

  it('shows the right answer after a wrong one', async () => {
    vi.spyOn(studyService, 'showTraining').mockResolvedValue(view(0, question('q1')));
    vi.spyOn(studyService, 'answerTraining').mockResolvedValue({
      ...view(1, null), result: { isCorrect: false, timedOut: false, correctAnswer: '498' },
    });
    renderAt('/study/training');

    fireEvent.click(await screen.findByRole('button', { name: '488' }));

    expect(await screen.findByRole('heading', { name: 'Not quite' })).toBeInTheDocument();
    expect(screen.getByText(/the missing value was/i)).toHaveTextContent('498');
  });

  it('tells the server when the time runs out with no answer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(studyService, 'showTraining').mockResolvedValue(view(0, question('q1', 2_000)));
    const answer = vi.spyOn(studyService, 'answerTraining').mockResolvedValue({
      ...view(1, null), result: { isCorrect: false, timedOut: true, correctAnswer: '498' },
    });
    renderAt('/study/training');
    await screen.findByText('Question 1 of 12');

    await act(async () => { vi.advanceTimersByTime(3_000); });

    await waitFor(() => expect(answer).toHaveBeenCalledWith('q1', null));
    expect(await screen.findByRole('heading', { name: "Time's up" })).toBeInTheDocument();
  });

  it('keeps the chosen answer and sends the same one again when saving failed', async () => {
    vi.spyOn(studyService, 'showTraining').mockResolvedValue(view(0, question('q1')));
    const answer = vi.spyOn(studyService, 'answerTraining')
      .mockRejectedValueOnce(new ApiError('Could not save your answer. Please try again.', 503))
      .mockResolvedValueOnce({ ...view(1, null), result: { isCorrect: true, timedOut: false, correctAnswer: '498' } });
    renderAt('/study/training');

    fireEvent.click(await screen.findByRole('button', { name: '498' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your answer');

    fireEvent.click(screen.getByRole('button', { name: /try again/i }));

    expect(await screen.findByRole('heading', { name: 'Correct' })).toBeInTheDocument();
    expect(answer).toHaveBeenNthCalledWith(2, 'q1', 0);
  });

  it('moves on when the server says the question is already closed', async () => {
    const show = vi.spyOn(studyService, 'showTraining')
      .mockResolvedValueOnce(view(0, question('q1')))
      .mockResolvedValueOnce(view(1, { ...question('q2'), options: ['11', '21', '31', '41'] }));
    vi.spyOn(studyService, 'answerTraining').mockRejectedValue(new ApiError('That question is closed', 409));
    renderAt('/study/training');

    fireEvent.click(await screen.findByRole('button', { name: '498' }));

    expect(await screen.findByText('Question 2 of 12')).toBeInTheDocument();
    expect(show).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('ends on the session page with the pupil’s typed name, showing no score', async () => {
    vi.spyOn(studyService, 'showTraining').mockResolvedValue(view(12, null));
    vi.spyOn(studyService, 'getStep').mockResolvedValue({ step: 'WAIT_TEACHER' });
    renderAt('/study/training');

    expect(await screen.findByRole('heading', { name: /well done, aina/i })).toBeInTheDocument();
    expect(screen.getByText(/please wait for your teacher/i)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\d+\s*(of|\/|out of)\s*12/i);
  });

  it('shows the last result before the finished screen', async () => {
    vi.spyOn(studyService, 'showTraining')
      .mockResolvedValueOnce(view(11, question('q12')))
      .mockResolvedValueOnce(view(12, null));
    vi.spyOn(studyService, 'answerTraining').mockResolvedValue({
      ...view(12, null), result: { isCorrect: true, timedOut: false, correctAnswer: '498' },
    });
    renderAt('/study/training');

    fireEvent.click(await screen.findByRole('button', { name: '498' }));
    expect(await screen.findByRole('heading', { name: 'Correct' })).toBeInTheDocument();
    expect(screen.getByText('Question 12 of 12')).toBeInTheDocument();

    vi.spyOn(studyService, 'getStep').mockResolvedValue({ step: 'WAIT_GROUP', ready: 1, size: 4 });
    fireEvent.click(screen.getByRole('button', { name: /finish/i }));
    expect(await screen.findByRole('heading', { name: /waiting for your group/i })).toBeInTheDocument();
  });
});

describe('study session page', () => {
  const game = (overrides: Record<string, unknown> = {}) => ({
    step: 'GAME' as const, isHost: true, roomCode: null,
    study: { mode: 'SOLO' as const, groupCode: 'G01', groupSize: 4 as const, session: 1, orderPosition: 1 as const },
    ...overrides,
  });

  beforeEach(() => {
    playerContext.player = participant;
    studyService.setScreenName('Aina');
    socketContext.connectSocket.mockReset();
  });

  it('sends a pupil who has not trained to the training round', async () => {
    vi.spyOn(studyService, 'getStep').mockResolvedValue({ step: 'TRAINING' });
    vi.spyOn(studyService, 'showTraining').mockResolvedValue(view(0, question('q1')));
    renderAt('/study/session');
    expect(await screen.findByRole('heading', { name: /training round/i })).toBeInTheDocument();
  });

  it('shows how many of the group are ready', async () => {
    vi.spyOn(studyService, 'getStep').mockResolvedValue({ step: 'WAIT_GROUP', ready: 3, size: 4 });
    renderAt('/study/session');
    expect(await screen.findByText('3 of 4 are ready.')).toBeInTheDocument();
  });

  it('moves on by itself when the server says the next step is ready', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(studyService, 'getStep')
      .mockResolvedValueOnce({ step: 'WAIT_GROUP', ready: 3, size: 4 })
      .mockResolvedValue(game());
    renderAt('/study/session');
    await screen.findByText('3 of 4 are ready.');

    await act(async () => { vi.advanceTimersByTime(3_100); });

    expect(await screen.findByRole('heading', { name: /play with the computer/i })).toBeInTheDocument();
    expect(screen.getByText('Game 1 of 2')).toBeInTheDocument();
  });

  it('starts the game the server planned, with nothing for the pupil to choose', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const planned = game({ study: { mode: 'MULTI', groupCode: 'G01', groupSize: 4, session: 1, orderPosition: 2 } });
    vi.spyOn(studyService, 'getStep').mockResolvedValue(planned);
    renderAt('/study/session');

    fireEvent.click(await screen.findByRole('button', { name: /start/i }));
    await act(async () => { vi.advanceTimersByTime(300); });

    expect(screen.getByText('Lobby')).toBeInTheDocument();
    expect(studyService.getPlan()).toEqual(planned);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('waits when the group’s shared game is not open yet', async () => {
    vi.spyOn(studyService, 'getStep').mockResolvedValue(game({
      isHost: false, study: { mode: 'MULTI', groupCode: 'G01', groupSize: 4, session: 1, orderPosition: 1 },
    }));
    renderAt('/study/session');

    expect(await screen.findByRole('heading', { name: /play with your classmates/i })).toBeInTheDocument();
    expect(screen.getByText(/your game is being set up/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /start/i })).not.toBeInTheDocument();
  });

  it('thanks the pupil when both games are played', async () => {
    vi.spyOn(studyService, 'getStep').mockResolvedValue({ step: 'DONE' });
    renderAt('/study/session');
    expect(await screen.findByRole('heading', { name: /all done/i })).toBeInTheDocument();
    expect(screen.getByText(/thank you for playing, aina/i)).toBeInTheDocument();
  });
});
