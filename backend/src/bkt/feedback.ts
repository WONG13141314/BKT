import type { MathChallenge } from '../features/game/game.types';

/** A short, private worked line for the learner who answered the question. */
export function buildWorkedFeedback(challenge: MathChallenge): string {
  const { questionData, skillName } = challenge;

  if (questionData.type === 'column') {
    // A printed minus sign (−), as in the hints, not the short hyphen stored in the data.
    const sign = questionData.operation === '-' ? '−' : questionData.operation;
    return `${skillName}: ${questionData.topNumber} ${sign} ${questionData.bottomNumber} = ${questionData.answer}.`;
  }

  const remainder = questionData.remainder > 0 ? ` remainder ${questionData.remainder}` : '';
  return `${skillName}: ${questionData.dividend} ÷ ${questionData.divisor} = ${questionData.quotient}${remainder}.`;
}
