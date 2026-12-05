// The study data export (plan #18): every table the analysis needs, as CSV
// files keyed by participant code, zipped with a README that explains them.
// Pure: the database supplies raw rows; nothing here reads or writes storage.

import { strToU8, zipSync } from 'fflate';
import { SKILL_NAMES } from '../game/game.constants';

type Row = Record<string, unknown>;

/** The raw rows the database hands over, one list per table. */
export interface StudyExportRows {
  participants: Row[];
  groups: Row[];
  groupChanges: Row[];
  games: Row[];
  gamePlayers: Row[];
  attempts: Row[];
  snapshots: Row[];
  feedback: Row[];
}

// ---- Normalising what the database driver returns ----

/** The HTTP driver can return JSON as text, booleans as 't'/'f' and numbers as strings. */
function json<T>(value: unknown): T | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try { return JSON.parse(value) as T; } catch { return null; }
  }
  return value as T;
}

function bool(value: unknown): boolean | null {
  if (value === null || value === undefined) return null;
  return value === true || value === 't' || value === 'true';
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function time(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(String(value).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(value)) ? '' : 'Z'));
  return Number.isFinite(date.getTime()) ? date.toISOString() : String(value);
}

function text(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

// ---- CSV ----

/** One CSV cell: quoted when it holds a comma, quote or line break (RFC 4180). */
function cell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s = typeof value === 'string' ? value : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(columns: readonly string[], rows: ReadonlyArray<Record<string, unknown>>): string {
  const lines = [columns.join(',')];
  for (const row of rows) lines.push(columns.map((column) => cell(row[column])).join(','));
  return lines.join('\r\n') + '\r\n';
}

const byCode = (a: Row, b: Row) =>
  String(a.participantCode ?? '').localeCompare(String(b.participantCode ?? ''), 'en', { numeric: true });

// ---- The files ----

const COLUMNS = {
  participants: ['participantCode', 'yearGroup', 'groupCode', 'trainingComplete', 'createdAt'],
  groups: ['groupCode', 'session', 'firstMode', 'createdAt'],
  groupChanges: ['participantCode', 'fromGroup', 'toGroup', 'note', 'createdAt'],
  games: ['gameId', 'roomCode', 'mode', 'groupCode', 'groupSize', 'session', 'orderPosition', 'status',
    'startedAt', 'endedAt', 'endReason', 'roundsPlayed', 'maxRounds'],
  gamePlayers: ['gameId', 'turnOrder', 'participantCode', 'isBot', 'shadowOf', 'rank', 'finalCash', 'finalNetWorth',
    'totalCorrect', 'totalQuestions', 'awayAtEnd', 'waitTotalMs', 'waitLongestMs'],
  attempts: ['attemptId', 'participantCode', 'gameId', 'context', 'skill', 'difficulty', 'level', 'levelAfter', 'regroupings', 'isCorrect',
    'timedOut', 'hintLevel', 'isIndependent', 'selectedAnswer', 'correctAnswer', 'timeMs', 'timeLimitSeconds',
    'pMasteryBefore', 'pMasteryAfter', 'predictedPCorrect', 'opportunityIndex', 'answeredAt', 'contentVersion',
    'bktParamsVersion', 'duelResult', 'speedUsualMs', 'speedRatio', 'speedCoins', 'questionJson'],
  snapshots: ['participantCode', ...SKILL_NAMES.map((s) => `mastery_${s}`), ...SKILL_NAMES.map((s) => `attempts_${s}`),
    'responseTimesMs', 'createdAt'],
  feedback: ['participantCode', 'gameId', 'mode', 'orderPosition', 'itemsVersion', 'enjoy1', 'enjoy2', 'enjoy3',
    'enjoy4', 'engagementScore', 'playAgain', 'preference', 'difficultyRating', 'createdAt'],
} as const;

function attemptRow(row: Row): Row {
  const question = json<Record<string, unknown>>(row.questionData) ?? {};
  const { contentVersion, bktParamsVersion, timingPolicy, hintUsage: _hints, speedDuel, ladder, ...shown } = question as Record<string, unknown> & {
    timingPolicy?: { timeLimitSeconds?: number };
    ladder?: { level?: number; after?: { level?: number } | null };
    speedDuel?: { usualMs?: number; ratio?: number | null; coins?: number; result?: string };
  };
  const timedOut = bool(row.timedOut);
  const hintLevel = num(row.hintLevel) ?? 0;
  return {
    attemptId: text(row.id),
    participantCode: text(row.participantCode),
    gameId: text(row.gameId),
    context: text(row.context),
    skill: text(row.skill),
    difficulty: num(row.difficulty),
    level: num(ladder?.level),
    levelAfter: num(ladder?.after?.level ?? ladder?.level),
    regroupings: num(shown.regroupings),
    isCorrect: bool(row.isCorrect),
    timedOut,
    hintLevel,
    // The answers that count as evidence for RQ1 and RQ3: no timeout, no hint.
    isIndependent: timedOut === false && hintLevel === 0,
    selectedAnswer: text(row.selectedAnswer),
    correctAnswer: text(row.correctAnswer),
    timeMs: num(row.timeMs),
    timeLimitSeconds: num(timingPolicy?.timeLimitSeconds),
    pMasteryBefore: num(row.pMasteryBefore),
    pMasteryAfter: num(row.pMasteryAfter),
    predictedPCorrect: num(row.predictedPCorrect),
    opportunityIndex: num(row.opportunityIndex),
    answeredAt: time(row.answeredAt),
    contentVersion: text(contentVersion),
    bktParamsVersion: text(bktParamsVersion),
    duelResult: text(speedDuel?.result),
    speedUsualMs: num(speedDuel?.usualMs),
    speedRatio: num(speedDuel?.ratio),
    speedCoins: num(speedDuel?.coins),
    questionJson: JSON.stringify(shown),
  };
}

function snapshotRow(row: Row): Row {
  const mastery = json<Record<string, number>>(row.mastery) ?? {};
  const attempts = json<Record<string, number>>(row.attempts) ?? {};
  const times = json<number[]>(row.responseTimesMs) ?? [];
  return {
    participantCode: text(row.participantCode),
    ...Object.fromEntries(SKILL_NAMES.map((s) => [`mastery_${s}`, num(mastery[s])])),
    ...Object.fromEntries(SKILL_NAMES.map((s) => [`attempts_${s}`, num(attempts[s])])),
    responseTimesMs: times.join(';'),
    createdAt: time(row.createdAt),
  };
}

function feedbackRow(row: Row): Row {
  const items = [row.enjoy1, row.enjoy2, row.enjoy3, row.enjoy4].map(num);
  const ratings = json<Record<string, string>>(row.ratings) ?? {};
  const complete = items.every((item): item is number => item !== null);
  return {
    participantCode: text(row.participantCode),
    gameId: text(row.gameId),
    mode: text(row.mode),
    orderPosition: num(row.orderPosition),
    itemsVersion: text(row.itemsVersion),
    enjoy1: items[0], enjoy2: items[1], enjoy3: items[2], enjoy4: items[3],
    // The RQ2 engagement score: the mean of the four face items (1 to 5).
    engagementScore: complete ? (items as number[]).reduce((sum, item) => sum + item, 0) / 4 : null,
    playAgain: text(row.playAgain),
    preference: text(row.preference),
    difficultyRating: ratings.Overall ?? null,
    createdAt: time(row.createdAt),
  };
}

/** Every file in the export, by file name, already as CSV text. */
export function studyExportFiles(rows: StudyExportRows): Record<string, string> {
  return {
    'participants.csv': toCsv(COLUMNS.participants, rows.participants.map((row) => ({
      participantCode: text(row.participantCode), yearGroup: num(row.yearGroup), groupCode: text(row.groupCode),
      trainingComplete: bool(row.trainingComplete), createdAt: time(row.createdAt),
    })).sort(byCode)),
    'groups.csv': toCsv(COLUMNS.groups, rows.groups.map((row) => ({
      groupCode: text(row.code), session: num(row.session), firstMode: text(row.firstMode), createdAt: time(row.createdAt),
    }))),
    'group_changes.csv': toCsv(COLUMNS.groupChanges, rows.groupChanges.map((row) => ({
      participantCode: text(row.participantCode), fromGroup: text(row.fromGroup), toGroup: text(row.toGroup),
      note: text(row.note), createdAt: time(row.createdAt),
    }))),
    'games.csv': toCsv(COLUMNS.games, rows.games.map((row) => ({
      gameId: text(row.id), roomCode: text(row.roomCode), mode: text(row.mode), groupCode: text(row.groupCode),
      groupSize: num(row.groupSize), session: num(row.session), orderPosition: num(row.orderPosition),
      status: text(row.status), startedAt: time(row.createdAt), endedAt: time(row.endedAt),
      endReason: text(row.endReason), roundsPlayed: num(row.round), maxRounds: num(row.maxRounds),
    }))),
    'game_players.csv': toCsv(COLUMNS.gamePlayers, rows.gamePlayers.map((row) => ({
      gameId: text(row.gameId), turnOrder: num(row.turnOrder), participantCode: text(row.participantCode),
      isBot: bool(row.isBot), shadowOf: text(row.shadowOf), rank: num(row.rank), finalCash: num(row.finalCash),
      finalNetWorth: num(row.finalNetWorth), totalCorrect: num(row.totalCorrect),
      totalQuestions: num(row.totalQuestions), awayAtEnd: bool(row.awayAtEnd),
      waitTotalMs: num(row.waitTotalMs), waitLongestMs: num(row.waitLongestMs),
    }))),
    'attempts.csv': toCsv(COLUMNS.attempts, rows.attempts.map(attemptRow)),
    'snapshots.csv': toCsv(COLUMNS.snapshots, rows.snapshots.map(snapshotRow).sort(byCode)),
    'feedback.csv': toCsv(COLUMNS.feedback, rows.feedback.map(feedbackRow)),
  };
}

/** A plain-text guide to the files, written into the ZIP beside them. */
export function studyExportReadme(exportedAt: Date, files: Record<string, string>): string {
  const count = (name: string) => Math.max(0, (files[name]?.split('\r\n').length ?? 2) - 2);
  return [
    'Mathopoly study data export',
    `Exported: ${exportedAt.toISOString()}`,
    '',
    'Study data only: study games, their seats and feedback, and every participant’s',
    'training-round and study-game answers. Pupils appear by participant code only;',
    'no names are stored. Times are ISO 8601 in UTC. Booleans are true/false; empty = no value.',
    '',
    `participants.csv  (${count('participants.csv')} rows)  one row per participant: year group, group, training finished.`,
    `groups.csv        (${count('groups.csv')} rows)  each group: session and the mode of its first game.`,
    `group_changes.csv (${count('group_changes.csv')} rows)  pupils moved between groups, with the note given.`,
    `games.csv         (${count('games.csv')} rows)  each study game: mode, group, size, session, play order,`,
    '                  start, end, end reason (FINISHED / TIME_UP / DISCONNECTED / ERROR; empty = interrupted).',
    `game_players.csv  (${count('game_players.csv')} rows)  each seat: participantCode (empty for bots), shadowOf =`,
    '                  the classmate a shadow bot copied, rank, money, answers, awayAtEnd.',
    '                  waitTotalMs / waitLongestMs = time spent waiting while others played',
    '                  (not own turn or own duel; not while away or bankrupt). Empty for bots.',
    `attempts.csv      (${count('attempts.csv')} rows)  each answer. gameId is empty for the training round (context`,
    '                  WARMUP). isIndependent = no timeout and no hint: the evidence used for RQ1 and RQ3.',
    '                  predictedPCorrect was logged BEFORE the answer and the mastery update.',
    '                  opportunityIndex numbers this pupil\'s answers on the skill, from 1, counting every',
    '                  answer (hinted and timed-out ones too); isIndependent marks the evidence.',
    '                  Speed Duel answers only: duelResult (WON / LOST / DRAW for this pupil), speedUsualMs',
    '                  (their usual time for the question), speedRatio (timeMs / speedUsualMs; below 1 =',
    '                  quicker than usual; empty if time ran out) and speedCoins (won or lost, RM).',
    '                  level = the digit level the question was asked at (1-5; empty = the original three',
    '                  tiers); levelAfter = the level after the answer (higher = moved up, lower = moved',
    '                  down). Each level has its own mastery estimate; pMasteryBefore is the estimate at',
    '                  the level asked, pMasteryAfter the estimate at levelAfter (a new level starts from',
    '                  part of the level below: see the ladder rules in the system description).',
    '                  questionJson is the question as shown (operands, missing part).',
    `snapshots.csv     (${count('snapshots.csv')} rows)  mastery and answer counts after the training round, per skill,`,
    '                  and the 12 training answer times (ms, separated by ;).',
    `feedback.csv      (${count('feedback.csv')} rows)  the screen after each study game: enjoy1-4 (1-5 faces),`,
    '                  engagementScore = their mean (RQ2), playAgain, preference (second game only),',
    '                  and difficultyRating: how hard the game\'s questions felt (RQ1; empty if none were asked).',
    '',
  ].join('\r\n');
}

/** The whole export as one ZIP file. */
export function studyExportZip(rows: StudyExportRows, exportedAt: Date = new Date()): Uint8Array {
  const files = studyExportFiles(rows);
  const entries: Record<string, Uint8Array> = { 'README.txt': strToU8(studyExportReadme(exportedAt, files)) };
  for (const [name, content] of Object.entries(files)) entries[name] = strToU8(content);
  return zipSync(entries, { level: 6, mtime: exportedAt });
}
