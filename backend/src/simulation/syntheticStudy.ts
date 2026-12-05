// ============================================
// A synthetic study dataset, in exactly the format of the researcher's export
// ============================================
//
// The analysis scripts (analysis/) are written before any pupil has played. To
// test them end to end, this builds a whole simulated study: participants in
// groups of four, each with a training round and two games in counterbalanced
// order, and writes it with the export's own code (studyExportFiles), so every
// file and column is the same as in a real download. Pupils play on the ladder
// (bkt/ladder.ts) as the study will: a placement round, then two games.
//
// The simulated engagement has a known effect of mode, so the RQ2 script can
// be checked to find it. It is a test fixture: none of it is real data.
//
// Usage (from backend/):
//   npx tsx src/simulation/syntheticStudy.ts --pupils 120 --out ../analysis/output/synthetic-export
// ============================================
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { normal, seededRandom, shuffle, type Random } from './learners';
import { makeLadderPupil, runLadderSession, type LadderAttempt, type LadderSnapshot } from './ladderStudy';
import type { QuestionMix } from './questionMix';
import { studyExportFiles, studyExportReadme, type StudyExportRows } from '../features/study/export';
import { generateLadderQuestion, LADDER_CONTENT_VERSION } from '../bkt/question.ladder';
import { DEFAULT_LADDER_RULES, LADDER_VERSION } from '../bkt/ladder';
import { QUESTION_TIME_LIMITS, QUESTION_TIMING_POLICY_VERSION, SPEED_USUAL_SHARE } from '../features/game/game.constants';
import { duelSpeedResult } from '../features/game/engine/speed';
import { BKT_PARAMS_VERSION } from '../bkt/bkt.defaults';

/** The mode effect built into the simulated engagement, on the 1–5 face scale. */
export const TRUE_MODE_EFFECT = 0.25;
/** The second game is rated a little lower than the first (order effect). */
export const TRUE_POSITION_EFFECT = -0.1;

/** A fixed question mix close to a real 12-round game, so no engine games are needed here. */
export const TYPICAL_MIX: QuestionMix = {
  games: 0, players: 4, rounds: 12,
  perPlayer: { mean: 9.7, p10: 6, p50: 10, p90: 13 },
  share: { SMART_BUY: 0.235, MATH_DUEL: 0.58, CHALLENGE_CARD: 0.105, JAIL_ESCAPE: 0.08 },
  counts: [5, 6, 7, 8, 8, 9, 9, 10, 10, 10, 11, 11, 12, 12, 13, 14],
};

const clampFace = (x: number) => Math.min(5, Math.max(1, Math.round(x)));

export interface SyntheticStudyOptions {
  pupils: number;
  seed: number;
  start: Date;
}

/** Build every table of a simulated study, as the database would hand them to the export. */
export function syntheticStudyRows({ pupils, seed, start }: SyntheticStudyOptions): StudyExportRows {
  const random: Random = seededRandom(seed);
  const restore = Math.random;
  Math.random = seededRandom(seed ^ 0x2545f491);
  try {
    const rows: StudyExportRows = {
      participants: [], groups: [], groupChanges: [], games: [], gamePlayers: [], attempts: [], snapshots: [], feedback: [],
    };
    const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000);
    const code = (i: number) => `P${String(i + 1).padStart(3, '0')}`;
    const groupCount = Math.ceil(pupils / 4);
    let attemptId = 0;

    for (let g = 0; g < groupCount; g++) {
      const groupCode = `G${String(g + 1).padStart(2, '0')}`;
      const firstMode = g % 2 === 0 ? 'SOLO' : 'MULTI';
      rows.groups.push({ code: groupCode, session: 1 + Math.floor(g / 6), firstMode, createdAt: at(g) });
      const members = Array.from({ length: 4 }, (_, k) => g * 4 + k).filter((i) => i < pupils);
      const groupEffect = normal(random) * 0.15;
      const roster = members.map((i) => ({ i, code: code(i), pupil: makeLadderPupil(code(i), i % 3 === 0 ? 'chain' : 'gradual', 'primary', random), engagement: normal(random) * 0.5 }));

      // Placement and both games for each pupil, from the game's own rules.
      const sessions = roster.map((r) => {
        const out: { snapshot?: LadderSnapshot } = {};
        const attempts = runLadderSession(r.pupil, { policy: 'ladder', length: 'study', rules: DEFAULT_LADDER_RULES }, TYPICAL_MIX, random, out);
        return { ...r, result: { attempts, snapshot: out.snapshot! } };
      });
      for (const s of sessions) {
        rows.participants.push({ participantCode: s.code, yearGroup: s.pupil.yearGroup ?? 5, groupCode, trainingComplete: true, createdAt: at(g) });
        rows.snapshots.push({
          participantCode: s.code, mastery: s.result.snapshot.mastery, attempts: s.result.snapshot.attempts,
          responseTimesMs: s.result.attempts.filter((a) => a.phase === 'training' && !a.timedOut).map(() => 4000 + Math.floor(random() * 14000)),
          createdAt: at(g + 10),
        });
        // The training round's answers belong to no game.
        addAttempts(rows, s.code, s.result.attempts.filter((a) => a.phase === 'training'), null, at(g + 2), random, () => `a${++attemptId}`);
      }

      for (const position of [1, 2] as const) {
        const mode = position === 1 ? firstMode : firstMode === 'SOLO' ? 'MULTI' : 'SOLO';
        const phase = position === 1 ? 'game1' : 'game2';
        const gameStart = 20 + (position - 1) * 22;
        // A classmates game is one shared game; a computer game is one game per pupil.
        const games = mode === 'MULTI' ? [sessions] : sessions.map((s) => [s]);
        for (const [n, table] of games.entries()) {
          const gameId = `${groupCode}-${position}-${n + 1}`;
          // Two games in the whole study were interrupted, and a few hit the clock.
          const interrupted = g === 3 && position === 2;
          const endReason = interrupted ? null : random() < 0.1 ? 'TIME_UP' : 'FINISHED';
          rows.games.push({
            id: gameId, roomCode: `R${g}${position}${n}`, mode, groupCode, groupSize: members.length, session: 1 + Math.floor(g / 6),
            orderPosition: position, status: interrupted ? 'PLAYING' : 'FINISHED', createdAt: at(g + gameStart),
            endedAt: interrupted ? null : at(g + gameStart + 17), endReason, round: endReason === 'TIME_UP' ? 10 : 12, maxRounds: 12,
          });
          const seats = mode === 'MULTI' ? table : [table[0], ...sessions.filter((s) => s !== table[0]).slice(0, 3).map((s) => ({ ...s, bot: true }))];
          const ranks = shuffle(seats.map((_, k) => k), random);
          seats.forEach((seat, k) => {
            const bot = 'bot' in seat;
            const answered = seat.result.attempts.filter((a) => a.phase === phase);
            rows.gamePlayers.push({
              gameId, turnOrder: k, participantCode: bot ? null : seat.code, isBot: bot, shadowOf: bot ? seat.code : null,
              rank: interrupted ? null : ranks[k] + 1, finalCash: 500 + Math.floor(random() * 500), finalNetWorth: 700 + Math.floor(random() * 600),
              totalCorrect: bot ? 0 : answered.filter((a) => a.correct).length, totalQuestions: bot ? 0 : answered.length, awayAtEnd: false,
              // Waiting is longer with classmates: three people take their turns at a person's pace.
              waitTotalMs: bot ? null : Math.round((mode === 'MULTI' ? 600_000 : 420_000) * (0.8 + random() * 0.4)),
              waitLongestMs: bot ? null : Math.round((mode === 'MULTI' ? 75_000 : 40_000) * (0.7 + random() * 0.6)),
            });
          });
          for (const s of table) addAttempts(rows, s.code, s.result.attempts.filter((a) => a.phase === phase), gameId, at(g + gameStart), random, () => `a${++attemptId}`);
        }

        // The feedback screen after this game: engagement with a known mode effect.
        for (const s of sessions) {
          if (g === 3 && position === 2 && s.i % 4 === 3) continue; // one pupil left before the screen
          const latent = 3.6 + (mode === 'MULTI' ? TRUE_MODE_EFFECT : 0) + (position === 2 ? TRUE_POSITION_EFFECT : 0) + s.engagement + groupEffect;
          const enjoy = [0, 1, 2, 3].map(() => clampFace(latent + normal(random) * 0.6));
          // One rating for the game, following (noisily) how often the pupil was right in it.
          const played = s.result.attempts.filter((a) => a.phase === phase);
          const rate = played.length ? played.filter((a) => a.correct).length / played.length : 0;
          const shift = rate + normal(random) * 0.15;
          const ratings = played.length ? { Overall: shift > 0.88 ? 'TOO_EASY' : shift < 0.5 ? 'TOO_HARD' : 'JUST_RIGHT' } : {};
          const mean = enjoy.reduce((a, b) => a + b, 0) / 4;
          rows.feedback.push({
            participantCode: s.code, gameId: games.length === 1 ? `${groupCode}-${position}-1` : `${groupCode}-${position}-${sessions.indexOf(s) + 1}`,
            mode, orderPosition: position, itemsVersion: 'imi-ie-v1',
            enjoy1: enjoy[0], enjoy2: enjoy[1], enjoy3: enjoy[2], enjoy4: enjoy[3],
            playAgain: mean >= 4 ? 'YES' : mean >= 3 ? 'MAYBE' : 'NO',
            preference: position === 2 ? (s.engagement + normal(random) * 0.4 > 0.3 ? 'MULTI' : random() < 0.5 ? 'SOLO' : 'SAME') : null,
            ratings, createdAt: at(g + gameStart + 18),
          });
        }
      }
    }
    rows.groupChanges.push({ participantCode: code(5), fromGroup: 'G02', toGroup: 'G02', note: 'Synthetic example of a logged move', createdAt: at(1) });
    return rows;
  } finally {
    Math.random = restore;
  }
}

function addAttempts(rows: StudyExportRows, participantCode: string, attempts: LadderAttempt[], gameId: string | null, start: Date, random: Random, nextId: () => string) {
  const seen = new Map<string, number>();
  // Count earlier answers on each skill (all of them, as the database's opportunity index does).
  for (const row of rows.attempts) if (row.participantCode === participantCode) seen.set(String(row.skill), (seen.get(String(row.skill)) ?? 0) + 1);
  let clock = start.getTime();
  for (const a of attempts) {
    const question = generateLadderQuestion(a.skill, a.level, a.tier);
    const limit = QUESTION_TIME_LIMITS[a.tier];
    const wrong = question.options.filter((_, i) => i !== question.correctIndex);
    const timeMs = a.timedOut ? limit * 1000 : Math.round(3000 + random() * (limit * 1000 - 4000));
    clock += timeMs + 20_000;
    const opportunity = (seen.get(a.skill) ?? 0) + 1;
    seen.set(a.skill, opportunity);
    // A Speed Duel answer in a game: speed against a usual time, coins, and the duel's result for this
    // pupil. The same in both modes (no built-in difference), so the RQ2 check should find them equivalent.
    const usualMs = Math.round(limit * 1000 * SPEED_USUAL_SHARE);
    const speed = duelSpeedResult({ isCorrect: a.correct, timedOut: a.timedOut, timeMs }, usualMs);
    const roll = random();
    const speedDuel = gameId && a.context === 'MATH_DUEL' ? {
      usualMs, ...speed,
      result: a.correct ? (roll < 0.55 ? 'WON' : roll < 0.7 ? 'DRAW' : 'LOST') : (roll < 0.6 ? 'LOST' : 'DRAW'),
    } : null;
    rows.attempts.push({
      id: nextId(), participantCode, gameId, context: a.context, skill: a.skill, difficulty: a.tier,
      questionData: {
        ...question.questionData, contentVersion: LADDER_CONTENT_VERSION, bktParamsVersion: BKT_PARAMS_VERSION,
        ladder: { version: LADDER_VERSION, level: a.level, tier: a.tier, rules: DEFAULT_LADDER_RULES, after: a.ladderAfter ?? null },
        timingPolicy: { version: QUESTION_TIMING_POLICY_VERSION, timeLimitSeconds: limit },
        hintUsage: { version: 'worked-step-v2', requestedAt: null },
        ...(speedDuel ? { speedDuel } : {}),
      },
      correctAnswer: question.options[question.correctIndex],
      selectedAnswer: a.timedOut ? null : a.correct ? question.options[question.correctIndex] : wrong[Math.floor(random() * wrong.length)],
      isCorrect: a.correct, timedOut: a.timedOut, timeMs, hintLevel: a.hinted ? 1 : 0,
      pMasteryBefore: a.masteryBefore, pMasteryAfter: a.masteryAfter, predictedPCorrect: a.predicted,
      opportunityIndex: opportunity, answeredAt: new Date(clock),
    });
  }
}

function main() {
  const list = process.argv.slice(2);
  const a: Record<string, string> = {};
  for (let i = 0; i < list.length; i += 2) a[list[i].replace(/^--/, '')] = list[i + 1];
  const out = resolve(a.out ?? '../analysis/output/synthetic-export');
  mkdirSync(out, { recursive: true });
  const rows = syntheticStudyRows({ pupils: Number(a.pupils ?? 120), seed: Number(a.seed ?? 4242), start: new Date('2027-03-01T01:00:00Z') });
  const files = studyExportFiles(rows);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(out, name), text);
  writeFileSync(join(out, 'README.txt'), studyExportReadme(new Date(), files)
    + '\nSYNTHETIC TEST DATA made by backend/src/simulation/syntheticStudy.ts. Not real pupils.\n'
    + `Built-in effects: mode (classmates) +${TRUE_MODE_EFFECT}, second game ${TRUE_POSITION_EFFECT}, on the 1-5 engagement score.\n`);
  console.log(`Synthetic export written to ${out}: ${rows.participants.length} pupils, ${rows.attempts.length} answers, ${rows.feedback.length} feedback screens.`);
}

if (process.argv[1] && /syntheticStudy\.ts$/.test(process.argv[1])) main();
