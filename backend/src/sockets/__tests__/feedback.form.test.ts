// The feedback screen a pupil gets after a study game (plan #13, #14, #16).

import { feedbackFormFor, publishFinishedToSocket } from '../game.publisher';
import { initializeGameState } from '../../features/game/game.engine';
import { rememberIssuedQuestion } from '../../features/game/engine/players';
import { calculateFinalScores } from '../../features/game/game.engine';
import { feedbackSchema, FEEDBACK_ITEMS_VERSION, type StudySettings } from '../../features/study/study';
import { makePrivateChallenge } from '../../test/game.fixtures';
import type { GameState } from '../../features/game/game.types';
import { makeSocket } from './socket.harness';

const study = (overrides: Partial<StudySettings> = {}): StudySettings => ({
  mode: 'SOLO', groupCode: 'G01', groupSize: 3, session: 1, orderPosition: 1, ...overrides,
});

const SEATS = [
  { id: 'a', playerId: 'pupil-a', name: 'Aina', color: '#6366f1', order: 0, participantCode: 'P001' },
  { id: 'b', playerId: 'bot_1', name: 'Bot Ali', color: '#f59e0b', order: 1, isBot: true },
];

function finished(settings?: StudySettings, overrides: Partial<GameState> = {}): GameState {
  return { ...initializeGameState('game_FEED', SEATS, 'db-game-1', settings), phase: 'FINISHED', ...overrides };
}

describe('feedback form after a study game', () => {
  it('goes to a pupil of a study game, with the game to rate', () => {
    expect(feedbackFormFor(finished(study()), 'pupil-a')).toEqual({
      gameRef: 'db-game-1', skills: [], askPreference: false,
    });
  });

  it('asks which mode they liked more after the second game only', () => {
    expect(feedbackFormFor(finished(study({ orderPosition: 1 })), 'pupil-a')?.askPreference).toBe(false);
    expect(feedbackFormFor(finished(study({ orderPosition: 2 })), 'pupil-a')?.askPreference).toBe(true);
  });

  it('is not sent for a normal game, a bot seat or someone who was not playing', () => {
    expect(feedbackFormFor(finished(), 'pupil-a')).toBeNull();
    expect(feedbackFormFor(finished(study()), 'bot_1')).toBeNull();
    expect(feedbackFormFor(finished(study()), 'someone-else')).toBeNull();
    expect(feedbackFormFor(finished(study()), undefined)).toBeNull();
  });

  it('lists the skills the pupil was asked, however they answered', () => {
    const state = finished(study());
    let seat = state.players[0];
    for (const skillName of ['Division', 'Addition', 'Division'] as const) {
      seat = rememberIssuedQuestion(seat, makePrivateChallenge({ skillName }));
    }
    // Asked, but never answered in time: the skill is still on the form.
    expect(seat.skillAttempts.Division).toBe(0);

    const form = feedbackFormFor({ ...state, players: [seat, state.players[1]] }, 'pupil-a');
    expect(form?.skills).toEqual(['Division', 'Addition']);
  });

  it('is sent however the game ended, so an early end still collects feedback', () => {
    for (const endReason of ['FINISHED', 'TIME_UP'] as const) {
      expect(feedbackFormFor(finished(study(), { endReason }), 'pupil-a')).not.toBeNull();
    }
  });

  it('travels with the game-over message, privately to the pupil', () => {
    const state = finished(study({ orderPosition: 2 }));
    const scores = calculateFinalScores(state);
    const pupil = makeSocket({ player: { id: 'pupil-a' } });
    const watcher = makeSocket({ player: { id: 'someone-else' } });

    publishFinishedToSocket(pupil, state, scores, null);
    publishFinishedToSocket(watcher, state, scores, null);

    expect(pupil.emit).toHaveBeenCalledWith('game:finished', {
      scores, masteryReport: null, feedback: { gameRef: 'db-game-1', skills: [], askPreference: true },
    });
    expect(watcher.emit).toHaveBeenCalledWith('game:finished', { scores, masteryReport: null });
  });

  it('leaves the game-over message of a normal game unchanged', () => {
    const state = finished();
    const scores = calculateFinalScores(state);
    const player = makeSocket({ player: { id: 'pupil-a' } });

    publishFinishedToSocket(player, state, scores, null);

    expect(player.emit).toHaveBeenCalledWith('game:finished', { scores, masteryReport: null });
  });
});

describe('feedback answers', () => {
  const answers = {
    gameRef: 'db-game-1', itemsVersion: FEEDBACK_ITEMS_VERSION, enjoy: [5, 4, 3, 5],
    playAgain: 'YES', ratings: { Overall: 'JUST_RIGHT' }, preference: null,
  };

  it('accepts four faces, play-again and one difficulty rating for the game', () => {
    expect(feedbackSchema.safeParse(answers).success).toBe(true);
    expect(feedbackSchema.safeParse({ ...answers, ratings: {} }).success).toBe(true);
    expect(feedbackSchema.safeParse({ ...answers, preference: 'MULTI' }).success).toBe(true);
  });

  it('refuses a face off the scale, a missing item or an unknown choice', () => {
    expect(feedbackSchema.safeParse({ ...answers, enjoy: [5, 4, 3, 6] }).success).toBe(false);
    expect(feedbackSchema.safeParse({ ...answers, enjoy: [5, 4, 0, 5] }).success).toBe(false);
    expect(feedbackSchema.safeParse({ ...answers, enjoy: [5, 4, 3] }).success).toBe(false);
    expect(feedbackSchema.safeParse({ ...answers, playAgain: 'SOMETIMES' }).success).toBe(false);
    expect(feedbackSchema.safeParse({ ...answers, ratings: { Overall: 'FINE' } }).success).toBe(false);
    // The rating is for the whole game now, not one per skill.
    expect(feedbackSchema.safeParse({ ...answers, ratings: { Addition: 'TOO_HARD' } }).success).toBe(false);
    expect(feedbackSchema.safeParse({ ...answers, preference: 'BOTH' }).success).toBe(false);
  });
});
