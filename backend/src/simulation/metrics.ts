// What one simulated class of pupils shows, measured the way RQ1 will be
// (Chapter 3.6.1): each pupil's right-answer rate on independent answers in
// both games (not the training round), classified only with 10 or more.
import type { SimAttempt } from './session';

export const TARGET_LOW = 0.60;
export const TARGET_HIGH = 0.85;
export const MIN_ANSWERS = 10;
export const MIN_SKILL_ANSWERS = 5;

export interface ClassMetrics {
  /** Share of pupils with enough independent answers to be classified. */
  classified: number;
  /** Of those classified: share within 60–85%, below, above. */
  inRange: number;
  below: number;
  above: number;
  /** Mean distance of classified pupils' rates from the middle of the range (0.725). */
  distance: number;
  /** Mean independent game answers per pupil. */
  answers: number;
  /** Share of pupil–skill pairs with 5 or more independent answers (per-skill results). */
  skillClassified: number;
  /** How well the game's predictions separate right from wrong answers (AUC), in-game independent answers. */
  auc: number;
  /** Mean absolute gap between the game's prediction and the true chance. */
  predictionError: number;
}

/** Area under the ROC curve, by ranks (ties share their rank). */
export function auc(scores: number[], labels: boolean[]): number {
  const order = scores.map((s, i) => [s, i] as const).sort((a, b) => a[0] - b[0]);
  const ranks = new Array<number>(scores.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    for (let k = i; k <= j; k++) ranks[order[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  const positives = labels.filter(Boolean).length;
  const negatives = labels.length - positives;
  if (positives === 0 || negatives === 0) return NaN;
  const rankSum = labels.reduce((sum, label, i) => sum + (label ? ranks[i] : 0), 0);
  return (rankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
}

export function classMetrics(attempts: SimAttempt[]): ClassMetrics {
  const inGame = attempts.filter((a) => a.phase !== 'training' && a.independent);
  const byPupil = new Map<string, SimAttempt[]>();
  for (const a of attempts) if (!byPupil.has(a.pupilId)) byPupil.set(a.pupilId, []);
  for (const a of inGame) byPupil.get(a.pupilId)!.push(a);

  const rates: number[] = [];
  let skillPairs = 0;
  let skillEnough = 0;
  let answerTotal = 0;
  for (const list of byPupil.values()) {
    answerTotal += list.length;
    if (list.length >= MIN_ANSWERS) rates.push(list.filter((a) => a.correct).length / list.length);
    const perSkill = new Map<string, number>();
    for (const a of list) perSkill.set(a.skill, (perSkill.get(a.skill) ?? 0) + 1);
    skillPairs += 4;
    skillEnough += [...perSkill.values()].filter((n) => n >= MIN_SKILL_ANSWERS).length;
  }
  const share = (test: (r: number) => boolean) => rates.length ? rates.filter(test).length / rates.length : NaN;
  return {
    classified: byPupil.size ? rates.length / byPupil.size : NaN,
    inRange: share((r) => r >= TARGET_LOW && r <= TARGET_HIGH),
    below: share((r) => r < TARGET_LOW),
    above: share((r) => r > TARGET_HIGH),
    distance: rates.length ? rates.reduce((s, r) => s + Math.abs(r - 0.725), 0) / rates.length : NaN,
    answers: byPupil.size ? answerTotal / byPupil.size : NaN,
    skillClassified: skillPairs ? skillEnough / skillPairs : NaN,
    auc: auc(inGame.map((a) => a.predicted), inGame.map((a) => a.correct)),
    predictionError: inGame.length ? inGame.reduce((s, a) => s + Math.abs(a.predicted - a.trueChance), 0) / inGame.length : NaN,
  };
}

/** Mean and Monte Carlo standard error over repetitions. */
export function meanAndError(values: number[]): { mean: number; mcse: number } {
  const finite = values.filter(Number.isFinite);
  const n = finite.length;
  if (n === 0) return { mean: NaN, mcse: NaN };
  const mean = finite.reduce((a, b) => a + b, 0) / n;
  const variance = n > 1 ? finite.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1) : 0;
  return { mean, mcse: Math.sqrt(variance / n) };
}
