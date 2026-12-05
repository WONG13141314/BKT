import {
  TRAINING_PER_SKILL,
  answerTraining,
  isQuestionOver,
  isTrainingComplete,
  showNextQuestion,
  startTraining,
  toPublicTraining,
  trainingPlan,
  trainingSnapshot,
  type TrainingState,
} from '../training';
import { ACTIVE_SKILL_NAMES, ANSWER_NETWORK_GRACE_MS, QUESTION_TIME_LIMITS } from '../../game/game.constants';
import { INITIAL_MASTERY } from '../../../bkt/bkt.defaults';
import { answersAcrossLevels } from '../../../bkt/ladder';
import { firstPlacementLevel } from '../../../bkt/placement';

const NOW = 1_700_000_000_000;
const TOTAL = ACTIVE_SKILL_NAMES.length * TRAINING_PER_SKILL;

/** Answer the question on screen, right or wrong, `seconds` after it appeared. */
function answer(state: TrainingState, correct: boolean, seconds = 5) {
  const question = state.current!;
  const wrong = (question.correctIndex + 1) % question.options.length;
  return answerTraining(state, question.id, correct ? question.correctIndex : wrong, question.startedAt + seconds * 1_000)!;
}

/** Play the whole round, deciding each answer from the question number. */
function play(decide: (index: number) => boolean | 'timeout'): TrainingState {
  let state = startTraining('pupil-1', NOW);
  let clock = NOW;
  for (let index = 0; index < TOTAL; index++) {
    state = showNextQuestion(state, clock);
    const choice = decide(index);
    const step = choice === 'timeout'
      ? answerTraining(state, state.current!.id, null, clock + 40_000)!
      : answer(state, choice);
    state = step.state;
    clock += 60_000;
  }
  return state;
}

describe('training round', () => {
  describe('what is asked', () => {
    it('asks twelve questions: three for every skill', () => {
      for (let run = 0; run < 50; run++) {
        const plan = trainingPlan();
        expect(plan).toHaveLength(12);
        for (const skill of ACTIVE_SKILL_NAMES) {
          expect(plan.filter((planned) => planned === skill)).toHaveLength(TRAINING_PER_SKILL);
        }
      }
    });

    it('meets every skill once before any skill comes back', () => {
      for (let run = 0; run < 50; run++) {
        const plan = trainingPlan();
        for (let round = 0; round < TRAINING_PER_SKILL; round++) {
          expect(new Set(plan.slice(round * 4, round * 4 + 4)).size).toBe(4);
        }
      }
    });

    it('asks easy questions with the normal time limit and no hint', () => {
      const state = showNextQuestion(startTraining('pupil-1', NOW), NOW);
      const question = state.current!;

      expect(question.difficulty).toBe(1);
      expect(question.context).toBe('WARMUP');
      expect(question.timeLimit).toBe(QUESTION_TIME_LIMITS[1]);
      expect(question.skillName).toBe(state.plan[0]);
      expect(question.hintRequestedAt).toBeUndefined();
    });

    it('does not start the clock until the pupil asks for the question', () => {
      const started = startTraining('pupil-1', NOW);
      expect(started.current).toBeNull();

      const shown = showNextQuestion(started, NOW + 30_000);
      expect(shown.current!.startedAt).toBe(NOW + 30_000);
      // Asking again keeps the same question and the same clock.
      expect(showNextQuestion(shown, NOW + 45_000)).toBe(shown);
    });

    it('never sends the answer to the browser', () => {
      const state = showNextQuestion(startTraining('pupil-1', NOW), NOW);
      const view = toPublicTraining(state);
      const sent = JSON.stringify(view);

      expect(view).toMatchObject({ total: 12, done: 0, complete: false });
      expect(view.question?.options).toHaveLength(4);
      expect(sent).not.toMatch(/"(correctIndex|answer|topNumber|bottomNumber|quotient|skillName|difficulty|text)":/);
      expect(view.question).not.toHaveProperty('hintsRemaining');
    });
  });

  describe('grading', () => {
    it('raises mastery for a right answer and lowers it for a wrong one', () => {
      const first = showNextQuestion(startTraining('pupil-1', NOW), NOW);
      const skill = first.current!.skillName;

      const right = answer(first, true);
      const wrong = answer(first, false);

      expect(right.result).toEqual({ isCorrect: true, timedOut: false, correctAnswer: first.current!.options[first.current!.correctIndex] });
      expect(right.state.mastery[skill]).toBeGreaterThan(INITIAL_MASTERY);
      expect(wrong.result).toMatchObject({ isCorrect: false, timedOut: false });
      expect(wrong.state.mastery[skill]).toBeLessThan(right.state.mastery[skill]);
      // Other skills are untouched.
      for (const other of ACTIVE_SKILL_NAMES.filter((name) => name !== skill)) {
        expect(right.state.mastery[other]).toBe(INITIAL_MASTERY);
      }
    });

    it('records the answer for the research table, with no game', () => {
      const first = showNextQuestion(startTraining('pupil-1', NOW), NOW);
      const { attempt } = answer(first, true, 7);

      expect(attempt).toMatchObject({
        player: { playerId: 'pupil-1', isBot: false },
        dbGameId: null,
        selectedIndex: first.current!.correctIndex,
        timeMs: 7_000,
        previousMastery: INITIAL_MASTERY,
        isCorrect: true,
      });
      expect(attempt.challenge.context).toBe('WARMUP');
      expect(attempt.newMastery).toBeGreaterThan(INITIAL_MASTERY);
    });

    it('treats running out of time as no evidence', () => {
      const first = showNextQuestion(startTraining('pupil-1', NOW), NOW);
      const skill = first.current!.skillName;
      const step = answerTraining(first, first.current!.id, null, NOW + 31_000)!;

      expect(step.result).toMatchObject({ isCorrect: false, timedOut: true });
      expect(step.state.mastery[skill]).toBe(INITIAL_MASTERY);
      expect(step.state.attempts[skill]).toBe(0);
      expect(step.state.responseTimesMs).toEqual([]);
      expect(step.attempt).toMatchObject({ selectedIndex: null, previousMastery: INITIAL_MASTERY, newMastery: INITIAL_MASTERY });
      // The question still counts as one of the twelve.
      expect(step.state.done).toBe(1);
    });

    it('counts an answer sent after the time limit as out of time', () => {
      const first = showNextQuestion(startTraining('pupil-1', NOW), NOW);
      const limit = QUESTION_TIME_LIMITS[1] * 1_000;

      // Chosen in time and only delayed on the network: still accepted.
      const delayed = answerTraining(first, first.current!.id, first.current!.correctIndex, NOW + limit + ANSWER_NETWORK_GRACE_MS - 1)!;
      const late = answerTraining(first, first.current!.id, first.current!.correctIndex, NOW + limit + ANSWER_NETWORK_GRACE_MS)!;

      expect(delayed.result).toMatchObject({ isCorrect: true, timedOut: false });
      expect(late.result).toMatchObject({ isCorrect: false, timedOut: true });
      expect(isQuestionOver(first, NOW + limit)).toBe(false);
      expect(isQuestionOver(first, NOW + limit + ANSWER_NETWORK_GRACE_MS)).toBe(true);
    });

    it('ignores an answer to a question that is not on screen', () => {
      const first = showNextQuestion(startTraining('pupil-1', NOW), NOW);
      const afterFirst = answer(first, true).state;

      expect(answerTraining(first, 'some-other-question', 0, NOW + 1_000)).toBeNull();
      // The same answer sent twice: the second finds nothing to grade.
      expect(answerTraining(afterFirst, first.current!.id, 0, NOW + 2_000)).toBeNull();
      expect(answerTraining(startTraining('pupil-1', NOW), 'anything', 0, NOW)).toBeNull();
    });

    it('refuses an option that does not exist', () => {
      const first = showNextQuestion(startTraining('pupil-1', NOW), NOW);
      const step = answerTraining(first, first.current!.id, 9, NOW + 1_000)!;
      expect(step.result).toMatchObject({ isCorrect: false, timedOut: true });
    });
  });

  describe('finishing', () => {
    it('ends after the twelfth question and offers no thirteenth', () => {
      const state = play(() => true);

      expect(state.done).toBe(12);
      expect(isTrainingComplete(state)).toBe(true);
      expect(state.completedAt).not.toBeNull();
      expect(showNextQuestion(state, NOW)).toBe(state);
      expect(toPublicTraining(state)).toEqual({ total: 12, done: 12, complete: true, question: null });
    });

    it('never repeats a question inside one round', () => {
      let state = startTraining('pupil-1', NOW);
      const seen = new Set<string>();
      for (let index = 0; index < TOTAL; index++) {
        state = showNextQuestion(state, NOW);
        seen.add(state.current!.fingerprint);
        state = answer(state, true).state;
      }
      expect(seen.size).toBe(TOTAL);
    });

    it('gives a snapshot with three answers for every skill when all were answered', () => {
      const snapshot = trainingSnapshot(play((index) => index % 2 === 0));

      // On the ladder the answers are spread over the levels placement visited.
      for (const skill of ACTIVE_SKILL_NAMES) {
        expect(answersAcrossLevels(snapshot.ladder![skill], snapshot.attempts[skill])).toBe(3);
      }
      expect(snapshot.responseTimesMs).toHaveLength(12);
      expect(Object.keys(snapshot.mastery).sort()).toEqual([...ACTIVE_SKILL_NAMES].sort());
      for (const value of Object.values(snapshot.mastery)) {
        expect(value).toBeGreaterThan(0);
        expect(value).toBeLessThan(1);
      }
    });

    it('places a pupil who knows the work high and one who does not low', () => {
      const strong = trainingSnapshot(play(() => true));
      const weak = trainingSnapshot(play(() => false));

      for (const skill of ACTIVE_SKILL_NAMES) {
        // The search starts in the middle (3 digits): three right answers reach
        // 5 digits (3, 4, 5); three wrong ones settle on 1 digit (3, 1, 1).
        expect(strong.ladder![skill].level).toBe(5);
        expect(weak.ladder![skill].level).toBe(1);
        // The levels passed on the way up keep what they showed.
        for (const level of [3, 4] as const) {
          expect(strong.ladder![skill].meters[level]!.p).toBeGreaterThan(INITIAL_MASTERY);
        }
        // A new level starts from part of the level below (carry-over).
        expect(strong.mastery[skill]).toBeGreaterThan(INITIAL_MASTERY);
        expect(weak.mastery[skill]).toBeLessThan(0.2);
      }
    });

    it('asks each training question at the level placement chose', () => {
      let state = startTraining('pupil-1', NOW);
      const skill = state.plan[0];
      state = showNextQuestion(state, NOW);
      expect(state.current!.level).toBe(firstPlacementLevel());
      const step = answer(state, true);
      expect(step.state.ladder![skill].level).toBe(4);
      expect(step.state.placement![skill]).toEqual([{ level: 3, isCorrect: true }]);
      // The saved attempt carries the whole ladder after the move.
      expect(step.attempt.ladderAfter).toMatchObject({ level: 4 });
    });

    it('keeps going from an older saved round that has no placement answers', () => {
      let state = startTraining('pupil-1', NOW);
      delete state.placement;
      const skill = state.plan[0];
      state = showNextQuestion(state, NOW);
      const step = answer(state, false);
      expect(step.state.placement![skill]).toEqual([{ level: 3, isCorrect: false }]);
    });

    it('leaves out of the snapshot what the pupil never answered', () => {
      const snapshot = trainingSnapshot(play(() => 'timeout'));

      expect(snapshot.attempts).toEqual({ Addition: 0, Subtraction: 0, Multiplication: 0, Division: 0 });
      expect(snapshot.responseTimesMs).toEqual([]);
      for (const skill of ACTIVE_SKILL_NAMES) expect(snapshot.mastery[skill]).toBe(INITIAL_MASTERY);
    });
  });
});
