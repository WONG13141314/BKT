import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../shared/utils/api';
import { FEEDBACK_ITEMS, FEEDBACK_ITEMS_VERSION, FeedbackScreen } from './FeedbackScreen';
import { studyService, type FeedbackForm } from '../study.service';

const form = (overrides: Partial<FeedbackForm> = {}): FeedbackForm => ({
  gameRef: 'db-game-1', skills: ['Addition', 'Division'], askPreference: false, ...overrides,
});

/** Tap one face (1 to 5) for the enjoyment item at `index`. */
function tapFace(index: number, face: number) {
  const group = screen.getByRole('radiogroup', { name: FEEDBACK_ITEMS[index] });
  fireEvent.click(within(group).getByRole('radio', { name: new RegExp(`^${face} of 5`) }));
}

function pick(question: string | RegExp, answer: string) {
  fireEvent.click(within(screen.getByRole('radiogroup', { name: question })).getByRole('radio', { name: answer }));
}

function answerEverything(askedQuestions = true) {
  [5, 4, 3, 5].forEach((face, index) => tapFace(index, face));
  pick('Would you play this again?', 'Maybe');
  if (askedQuestions) pick('How hard were the questions in this game?', 'Just right');
}

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('feedback screen', () => {
  it('shows four items with five faces each, on one screen', () => {
    render(<FeedbackScreen form={form()} onDone={vi.fn()} />);

    expect(screen.getByRole('heading', { name: /how was that game/i })).toBeInTheDocument();
    for (const item of FEEDBACK_ITEMS) {
      const faces = within(screen.getByRole('radiogroup', { name: item })).getAllByRole('radio');
      expect(faces).toHaveLength(5);
      expect(faces[0]).toHaveAccessibleName('1 of 5: Not at all true');
      expect(faces[4]).toHaveAccessibleName('5 of 5: Very true');
    }
  });

  it('asks one question about how hard the game was, and only if the pupil met a question', () => {
    const { rerender } = render(<FeedbackScreen form={form({ skills: ['Subtraction', 'Division'] })} onDone={vi.fn()} />);
    const groups = screen.getAllByRole('radiogroup', { name: 'How hard were the questions in this game?' });
    expect(groups).toHaveLength(1);
    expect(within(groups[0]).getAllByRole('radio').map((option) => option.textContent))
      .toEqual(['Too easy', 'Just right', 'Too hard']);
    expect(screen.queryByRole('radiogroup', { name: /subtraction questions/i })).not.toBeInTheDocument();

    rerender(<FeedbackScreen form={form({ skills: [] })} onDone={vi.fn()} />);
    expect(screen.queryByRole('radiogroup', { name: 'How hard were the questions in this game?' })).not.toBeInTheDocument();
  });

  it('asks which mode they liked more after the second game only', () => {
    const { rerender } = render(<FeedbackScreen form={form()} onDone={vi.fn()} />);
    expect(screen.queryByRole('radiogroup', { name: 'Which did you like more?' })).not.toBeInTheDocument();

    rerender(<FeedbackScreen form={form({ askPreference: true })} onDone={vi.fn()} />);
    expect(within(screen.getByRole('radiogroup', { name: 'Which did you like more?' }))
      .getAllByRole('radio').map((option) => option.textContent))
      .toEqual(['With the computer', 'With classmates', 'Both the same']);
  });

  it('keeps Done locked until every question has an answer', () => {
    render(<FeedbackScreen form={form()} onDone={vi.fn()} />);
    const done = screen.getByRole('button', { name: /done/i });
    expect(done).toHaveAttribute('aria-disabled', 'true');

    [5, 4, 3, 5].forEach((face, index) => tapFace(index, face));
    pick('Would you play this again?', 'Yes');
    expect(done).toHaveAttribute('aria-disabled', 'true');

    pick('How hard were the questions in this game?', 'Too hard');
    expect(done).toHaveAttribute('aria-disabled', 'false');
    expect(screen.queryByText(/answer every question/i)).not.toBeInTheDocument();
  });

  it('marks the unanswered questions in red when Done is tapped too early, and sends nothing', () => {
    const send = vi.spyOn(studyService, 'sendFeedback');
    render(<FeedbackScreen form={form()} onDone={vi.fn()} />);
    [5, 4, 3, 5].forEach((face, index) => tapFace(index, face));
    pick('Would you play this again?', 'Yes');

    fireEvent.click(screen.getByRole('button', { name: /done/i }));

    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Please answer the questions marked in red.');
    const missing = [...document.querySelectorAll('.feedback-question.is-missing legend')].map((legend) => legend.textContent);
    expect(missing).toEqual(['How hard were the questions in this game?']);

    pick('How hard were the questions in this game?', 'Just right');
    expect(document.querySelectorAll('.feedback-question.is-missing')).toHaveLength(0);
  });

  it('lets a pupil change a face before sending', () => {
    render(<FeedbackScreen form={form()} onDone={vi.fn()} />);
    tapFace(0, 2);
    tapFace(0, 4);

    const faces = within(screen.getByRole('radiogroup', { name: FEEDBACK_ITEMS[0] })).getAllByRole('radio');
    expect(faces.map((face) => face.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false', 'true', 'false']);
  });

  it('sends the faces as 1 to 5 with the other answers, then shows the results', async () => {
    const send = vi.spyOn(studyService, 'sendFeedback').mockResolvedValue({ saved: true });
    const onDone = vi.fn();
    render(<FeedbackScreen form={form()} onDone={onDone} />);
    answerEverything();

    fireEvent.click(screen.getByRole('button', { name: /done/i }));

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith({
      gameRef: 'db-game-1', itemsVersion: FEEDBACK_ITEMS_VERSION, enjoy: [5, 4, 3, 5],
      playAgain: 'MAYBE', ratings: { Overall: 'JUST_RIGHT' }, preference: null,
    });
    // A reload now goes straight to the results.
    expect(studyService.isFeedbackSent('db-game-1')).toBe(true);
  });

  it('sends the preferred mode after the second game', async () => {
    const send = vi.spyOn(studyService, 'sendFeedback').mockResolvedValue({ saved: true });
    render(<FeedbackScreen form={form({ skills: [], askPreference: true })} onDone={vi.fn()} />);
    answerEverything(false);
    expect(screen.getByRole('button', { name: /done/i })).toHaveAttribute('aria-disabled', 'true');
    pick('Which did you like more?', 'With classmates');

    fireEvent.click(screen.getByRole('button', { name: /done/i }));

    await waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ preference: 'MULTI', ratings: {} })));
  });

  it('keeps the answers and offers to try again when saving failed', async () => {
    const send = vi.spyOn(studyService, 'sendFeedback')
      .mockRejectedValueOnce(new ApiError('Internal server error', 500))
      .mockResolvedValueOnce({ saved: true });
    const onDone = vi.fn();
    render(<FeedbackScreen form={form()} onDone={onDone} />);
    answerEverything();

    fireEvent.click(screen.getByRole('button', { name: /done/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Internal server error');
    expect(onDone).not.toHaveBeenCalled();
    expect(studyService.isFeedbackSent('db-game-1')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0]);
  });
});
