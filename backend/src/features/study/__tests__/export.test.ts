import { strFromU8, unzipSync } from 'fflate';
import { studyExportFiles, studyExportZip, toCsv, type StudyExportRows } from '../export';

const EMPTY: StudyExportRows = {
  participants: [], groups: [], groupChanges: [], games: [], gamePlayers: [], attempts: [], snapshots: [], feedback: [],
};

/** The rows of one CSV file, as objects keyed by column. */
function parse(csv: string): Array<Record<string, string>> {
  const [header, ...lines] = csv.trimEnd().split('\r\n');
  const columns = header.split(',');
  return lines.map((line) => {
    const cells: string[] = [];
    let current = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (quoted) {
        if (char === '"' && line[i + 1] === '"') { current += '"'; i++; } else if (char === '"') quoted = false; else current += char;
      } else if (char === '"') quoted = true;
      else if (char === ',') { cells.push(current); current = ''; } else current += char;
    }
    cells.push(current);
    return Object.fromEntries(columns.map((column, index) => [column, cells[index] ?? '']));
  });
}

describe('the study data export', () => {
  it('quotes cells that hold commas, quotes or line breaks', () => {
    const csv = toCsv(['a', 'b', 'c'], [{ a: 'plain', b: 'one, two', c: 'say "hi"\nthere' }, { a: null, b: 3, c: true }]);
    expect(csv).toBe('a,b,c\r\nplain,"one, two","say ""hi""\nthere"\r\n,3,true\r\n');
  });

  it('turns each answer into one tidy row, marking the independent ones', () => {
    const files = studyExportFiles({
      ...EMPTY,
      attempts: [
        {
          id: 'a1', participantCode: 'P001', gameId: null, context: 'WARMUP', skill: 'Addition', difficulty: '1',
          // The database driver may hand JSON back as text and booleans as 't'/'f'.
          questionData: JSON.stringify({
            type: 'column', operation: '+', topNumber: 123, bottomNumber: 456, regroupings: 0,
            contentVersion: 'kssr-y4-v1', bktParamsVersion: 'kt-idem-v1',
            timingPolicy: { timeLimitSeconds: 30 }, hintUsage: { version: 'worked-step-v2' },
          }),
          correctAnswer: '579', selectedAnswer: '579', isCorrect: 't', timedOut: 'f', timeMs: '4200', hintLevel: 0,
          pMasteryBefore: 0.1, pMasteryAfter: 0.33, predictedPCorrect: 0.365, opportunityIndex: 1,
          answeredAt: '2026-11-25 01:02:03.456',
        },
        {
          id: 'a2', participantCode: 'P001', gameId: 'db-game-1', context: 'SMART_BUY', skill: 'Division', difficulty: 2,
          questionData: { type: 'division', regroupings: 1 }, correctAnswer: '7', selectedAnswer: null,
          isCorrect: false, timedOut: true, timeMs: null, hintLevel: 1, pMasteryBefore: 0.5, pMasteryAfter: 0.5,
          predictedPCorrect: 0.6, opportunityIndex: 3, answeredAt: new Date('2026-11-25T02:00:00Z'),
        },
      ],
    });
    const [warmup, inGame] = parse(files['attempts.csv']);
    expect(warmup).toMatchObject({
      participantCode: 'P001', gameId: '', context: 'WARMUP', skill: 'Addition', difficulty: '1', regroupings: '0',
      isCorrect: 'true', timedOut: 'false', hintLevel: '0', isIndependent: 'true', timeMs: '4200', timeLimitSeconds: '30',
      predictedPCorrect: '0.365', answeredAt: '2026-11-25T01:02:03.456Z', contentVersion: 'kssr-y4-v1',
      bktParamsVersion: 'kt-idem-v1',
    });
    // The question as shown, without the bookkeeping that has its own columns.
    expect(JSON.parse(warmup.questionJson)).toEqual({
      type: 'column', operation: '+', topNumber: 123, bottomNumber: 456, regroupings: 0,
    });
    // A timeout or a hint is kept, but is not independent evidence.
    expect(inGame).toMatchObject({ gameId: 'db-game-1', timedOut: 'true', hintLevel: '1', isIndependent: 'false', selectedAnswer: '' });
  });

  it('gives a Speed Duel answer its result, usual time, speed and coins, and leaves them out of the question', () => {
    const files = studyExportFiles({
      ...EMPTY,
      attempts: [{
        id: 'd1', participantCode: 'P001', gameId: 'db-game-1', context: 'MATH_DUEL', skill: 'Addition', difficulty: 2,
        questionData: { type: 'column', regroupings: 1, timingPolicy: { timeLimitSeconds: 45 },
          speedDuel: { usualMs: 14_000, ratio: 0.5, coins: 22, result: 'WON' } },
        correctAnswer: '10', selectedAnswer: '10', isCorrect: true, timedOut: false, timeMs: 7_000, hintLevel: 0,
        pMasteryBefore: 0.5, pMasteryAfter: 0.6, predictedPCorrect: 0.6, opportunityIndex: 4, answeredAt: new Date('2026-11-25T02:00:00Z'),
      }, {
        id: 'b1', participantCode: 'P001', gameId: 'db-game-1', context: 'SMART_BUY', skill: 'Addition', difficulty: 1,
        questionData: { type: 'column' }, correctAnswer: '1', selectedAnswer: '1', isCorrect: true, timedOut: false, timeMs: 5_000,
        hintLevel: 0, pMasteryBefore: 0.5, pMasteryAfter: 0.6, predictedPCorrect: 0.6, opportunityIndex: 5, answeredAt: new Date('2026-11-25T02:01:00Z'),
      }],
    });
    const [duel, buy] = parse(files['attempts.csv']);
    expect(duel).toMatchObject({ level: '', levelAfter: '' });
    expect(duel).toMatchObject({ duelResult: 'WON', speedUsualMs: '14000', speedRatio: '0.5', speedCoins: '22' });
    expect(JSON.parse(duel.questionJson)).toEqual({ type: 'column', regroupings: 1 });
    expect(buy).toMatchObject({ duelResult: '', speedUsualMs: '', speedRatio: '', speedCoins: '' });
  });

  it('gives a ladder answer its level and the level after it, and leaves the ladder out of the question', () => {
    const files = studyExportFiles({
      ...EMPTY,
      attempts: [{
        id: 'l1', participantCode: 'P001', gameId: 'db-game-1', context: 'SMART_BUY', skill: 'Addition', difficulty: 3,
        questionData: {
          type: 'column', regroupings: 2, contentVersion: 'ladder-v1',
          ladder: { version: 'ladder-v1', level: 3, tier: 3, rules: {}, after: { version: 'ladder-v1', level: 4, meters: {} } },
        },
        correctAnswer: '900', selectedAnswer: '900', isCorrect: true, timedOut: false, timeMs: 9_000, hintLevel: 0,
        pMasteryBefore: 0.94, pMasteryAfter: 0.53, predictedPCorrect: 0.8, opportunityIndex: 6, answeredAt: new Date('2026-11-25T02:00:00Z'),
      }],
    });
    const [moved] = parse(files['attempts.csv']);
    expect(moved).toMatchObject({ level: '3', levelAfter: '4', contentVersion: 'ladder-v1' });
    expect(JSON.parse(moved.questionJson)).toEqual({ type: 'column', regroupings: 2 });
  });

  it('spreads snapshots into one column per skill, and gives the game\'s difficulty rating', () => {
    const files = studyExportFiles({
      ...EMPTY,
      snapshots: [{
        participantCode: 'P002', mastery: { Addition: 0.9, Division: 0.1 }, attempts: '{"Addition":3,"Division":3}',
        responseTimesMs: [4200, 6100], createdAt: '2026-11-25T01:00:00Z',
      }],
      feedback: [{
        participantCode: 'P002', gameId: 'db-game-1', mode: 'SOLO', orderPosition: 1, itemsVersion: 'placeholder-v1',
        enjoy1: 5, enjoy2: 4, enjoy3: '4', enjoy4: 3, playAgain: 'YES', preference: null,
        ratings: { Overall: 'JUST_RIGHT' }, createdAt: '2026-11-25T01:30:00Z',
      }],
    });
    expect(parse(files['snapshots.csv'])[0]).toMatchObject({
      mastery_Addition: '0.9', mastery_Subtraction: '', mastery_Division: '0.1', attempts_Addition: '3',
      responseTimesMs: '4200;6100',
    });
    expect(parse(files['feedback.csv'])[0]).toMatchObject({
      enjoy3: '4', engagementScore: '4', playAgain: 'YES', preference: '',
      difficultyRating: 'JUST_RIGHT',
    });
  });

  it('keeps bots apart from pupils and records who a shadow bot copied', () => {
    const files = studyExportFiles({
      ...EMPTY,
      gamePlayers: [
        { gameId: 'g1', turnOrder: 0, participantCode: 'P001', isBot: false, shadowOf: null, rank: 2, awayAtEnd: 'f',
          waitTotalMs: '412000', waitLongestMs: 38000 },
        { gameId: 'g1', turnOrder: 1, participantCode: null, isBot: 't', shadowOf: 'P002', rank: 1, awayAtEnd: false,
          waitTotalMs: null, waitLongestMs: null },
      ],
    });
    const [pupil, bot] = parse(files['game_players.csv']);
    expect(pupil).toMatchObject({ participantCode: 'P001', isBot: 'false', shadowOf: '', waitTotalMs: '412000', waitLongestMs: '38000' });
    expect(bot).toMatchObject({ participantCode: '', isBot: 'true', shadowOf: 'P002', rank: '1', waitTotalMs: '', waitLongestMs: '' });
  });

  it('zips every file with a README that counts the rows', () => {
    const zip = studyExportZip({ ...EMPTY, participants: [{ participantCode: 'P001', yearGroup: 4 }] },
      new Date('2026-11-25T03:00:00Z'));
    const files = unzipSync(zip);
    expect(Object.keys(files)).toHaveLength(9);
    const readme = strFromU8(files['README.txt']);
    expect(readme).toContain('Exported: 2026-11-25T03:00:00.000Z');
    expect(readme).toContain('participants.csv  (1 rows)');
    expect(readme).toContain('attempts.csv      (0 rows)');
  });
});
