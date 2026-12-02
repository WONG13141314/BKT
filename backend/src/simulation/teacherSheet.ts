// ============================================
// Teacher review sheet (plan #23)
// ============================================
//
// An optional printable page for a teacher to look over the questions
// (not part of the study method; content follows the KSSR DSKP): sample questions for every skill and tier, drawn by the
// game's own generator and laid out as the pupils see them, with the answer
// for the teacher, then the questionnaire exactly as worded on screen.
// The teacher ticks whether each tier fits the Year 4 syllabus, whether the
// tiers get harder, whether the hard tier is hard enough for Year 6, and
// whether 10-year-olds will understand the questionnaire.
//
// Usage (from backend/):
//   npx tsx src/simulation/teacherSheet.ts --per-tier 3 --out ../analysis/output/teacher-review-sheet.html
// ============================================
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { generateQuestion, QUESTION_CONTENT_VERSION } from '../bkt/question.generator';
import { redactQuestionData } from '../features/game/challenge.public';
import { QUESTION_TIME_LIMITS, SKILL_NAMES } from '../features/game/game.constants';
import type { PublicColumnQuestion, PublicLongDivisionQuestion, QuestionData } from '../features/game/game.types';
import { seededRandom } from './learners';

const TIER_NAMES = { 1: 'Easy', 2: 'Medium', 3: 'Hard' } as const;
const TIER_RULES: Record<string, Record<1 | 2 | 3, string>> = {
  Addition: { 1: '3-digit + 3-digit, no carrying', 2: '4-digit + 4-digit, one carry', 3: '5-digit + 4/5-digit, two or more carries' },
  Subtraction: { 1: '3-digit − 3-digit, no borrowing', 2: '4-digit − 4-digit, one borrow', 3: '5-digit − 4/5-digit, two or more borrows (some across zeros)' },
  Multiplication: { 1: '2/3-digit × 2–5, at most one carry', 2: '3-digit × 3–9 or 4-digit × 2–5, with carrying', 3: '4-digit × 6–9 or 5-digit × 4–9, three or more carries' },
  Division: { 1: 'one step of 3-digit ÷ 2–5, exact', 2: 'one step of 4-digit ÷ 4–9, with remainder', 3: 'one step of 4/5-digit ÷ a 2-digit number' },
};

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cells = (row: string[], extra = '') => row.map((c) => `<td class="${c === '?' ? 'q' : ''}${extra}">${c === '?' ? '?' : escape(c)}</td>`).join('');

function columnHtml(q: PublicColumnQuestion): string {
  const sign = q.operation === '-' ? '−' : q.operation;
  return `<table class="sum">
    <tr><td></td>${cells(q.topCells)}</tr>
    <tr><td class="op">${sign}</td>${cells(q.bottomCells)}</tr>
    <tr class="line"><td></td>${cells(q.answerCells)}</tr>
  </table>`;
}

function divisionHtml(q: PublicLongDivisionQuestion): string {
  const width = q.dividendCells.length;
  const rows = [`<tr><td></td>${cells(q.quotientCells)}</tr>`, `<tr><td class="divisor">${q.divisor})</td>${cells(q.dividendCells, ' top')}</tr>`];
  for (const step of q.steps) {
    rows.push(`<tr><td class="op">${step.showMinus ? '−' : ''}</td>${step.productCells.map((c, i) => `<td class="${c === '?' ? 'q' : ''}${i >= step.lineFrom && i <= step.lineTo ? ' under' : ''}">${escape(c)}</td>`).join('')}</tr>`);
    if (step.resultCells) rows.push(`<tr><td></td>${cells(step.resultCells)}</tr>`);
  }
  if (q.remainderCell !== null) rows.push(`<tr><td colspan="${width + 1}" class="rem">remainder ${q.remainderCell === '?' ? '<span class="q">?</span>' : escape(q.remainderCell)}</td></tr>`);
  return `<table class="sum">${rows.join('')}</table>`;
}

function questionHtml(data: QuestionData): string {
  const shown = redactQuestionData(data);
  return shown.type === 'column' ? columnHtml(shown as PublicColumnQuestion) : divisionHtml(shown as PublicLongDivisionQuestion);
}

/** The four face items as the pupils see them, read from the feedback screen itself. */
export function feedbackItems(source = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../../../frontend/src/features/study/components/FeedbackScreen.tsx')): string[] {
  const text = readFileSync(source, 'utf8');
  const block = text.match(/FEEDBACK_ITEMS = \[([\s\S]*?)\]/);
  if (!block) throw new Error('Could not find FEEDBACK_ITEMS in the feedback screen');
  return [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

export function teacherSheetHtml(perTier: number, seed: number, items: string[]): string {
  const restore = Math.random;
  Math.random = seededRandom(seed);
  try {
    const sections = SKILL_NAMES.map((skill) => {
      const tiers = ([1, 2, 3] as const).map((tier) => {
        const samples = Array.from({ length: perTier }, () => generateQuestion(skill, tier));
        const shown = samples.map((q) => `<div class="card">${questionHtml(q.questionData)}<div class="key">Answer: ${escape(q.options[q.correctIndex])}</div><div class="choices">Choices: ${q.options.map(escape).join(' · ')}</div></div>`).join('');
        return `<div class="tier"><h3>${TIER_NAMES[tier]} <small>${TIER_RULES[skill][tier]} · ${QUESTION_TIME_LIMITS[tier]} s</small></h3>
          <div class="cards">${shown}</div>
          <p class="ticks">Fits the Year 4 syllabus (KSSR 1.6)? ☐ Yes ☐ No &nbsp; ${tier > 1 ? `Harder than ${TIER_NAMES[(tier - 1) as 1 | 2]}? ☐ Yes ☐ No` : ''} ${tier === 3 ? '&nbsp; Hard enough for Year 6? ☐ Yes ☐ No' : ''}</p></div>`;
      }).join('');
      return `<section><h2>${skill}</h2>${tiers}<p class="notes">Notes: ________________________________________________</p></section>`;
    }).join('');

    const faces = items.map((item) => `<li>${escape(item)} <span class="scale">(5 faces, from “Not at all true” to “Very true”)</span><br>Clear for a 10-year-old? ☐ Yes ☐ No &nbsp; Better wording: ____________________</li>`).join('');
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Mathopoly – teacher review sheet</title>
<style>
  body { font: 11pt Verdana, sans-serif; margin: 18mm; color: #000; }
  h1 { font-size: 16pt; margin: 0 0 4pt; } h2 { font-size: 13pt; border-bottom: 2px solid #000; margin-top: 16pt; page-break-before: auto; }
  h3 { font-size: 11pt; margin: 8pt 0 4pt; } h3 small { font-weight: normal; color: #444; }
  .intro { border: 2px solid #000; padding: 8pt; } .cards { display: flex; gap: 10pt; flex-wrap: wrap; }
  .card { border: 1.5px solid #000; border-radius: 4pt; padding: 6pt 10pt; min-width: 120pt; break-inside: avoid; }
  table.sum { border-collapse: collapse; font: 13pt 'Courier New', monospace; margin: 0 auto; }
  table.sum td { width: 14pt; height: 16pt; text-align: center; padding: 0 1pt; }
  td.q { border: 1.5px dashed #000; font-weight: bold; } td.op { width: 16pt; } td.divisor { text-align: right; padding-right: 2pt; }
  tr.line td { border-top: 2px solid #000; } td.top { border-top: 2px solid #000; } td.under { border-bottom: 1.5px solid #000; }
  td.rem { text-align: left; font-size: 10pt; } .key { font-size: 9pt; color: #333; margin-top: 4pt; } .choices { font-size: 8pt; color: #666; }
  .ticks, .notes { font-size: 9.5pt; } section { break-inside: auto; } .tier { break-inside: avoid; }
  ol li { margin-bottom: 6pt; } .scale { color: #555; font-size: 9pt; }
  @media print { body { margin: 12mm; } }
</style></head><body>
<h1>Mathopoly – teacher review sheet</h1>
<p>About 15 minutes. Questions bank ${QUESTION_CONTENT_VERSION}; ${perTier} examples per tier, drawn by the game itself (the game makes new ones each time).</p>
<div class="intro"><strong>What to check</strong>
<ol><li>Do the questions fit the Year 4 standard (KSSR Content Standard 1.6, whole numbers within 100 000)?</li>
<li>Does each tier get harder: easy, then medium, then hard?</li>
<li>Is the hard tier hard enough for a Year 6 pupil?</li>
<li>Will a 10-year-old understand the questionnaire after each game?</li></ol>
Pupils pick one of four choices for the box marked <span style="border:1.5px dashed #000;padding:0 3pt">?</span>. The answer and the choices are printed for you only.</div>
${sections}
<section><h2>Questionnaire after each game</h2>
<p>One screen with large faces, shown before the pupil sees any results. “There are no right or wrong answers.”</p>
<ol>${faces}
<li>Would you play this again? <span class="scale">(Yes · Maybe · No)</span><br>Clear? ☐ Yes ☐ No</li>
<li>How hard were the questions in this game? <span class="scale">(Too easy · Just right · Too hard; asked if the pupil met a question)</span><br>Clear? ☐ Yes ☐ No</li>
<li>After the second game only: Which did you like more? <span class="scale">(With the computer · With classmates · Both the same)</span><br>Clear? ☐ Yes ☐ No</li></ol>
<p class="notes">Other comments: ______________________________________________________________</p>
<p class="notes">Reviewed by: ____________________ &nbsp; Date: ____________</p></section>
</body></html>`;
  } finally {
    Math.random = restore;
  }
}

function main() {
  const list = process.argv.slice(2);
  const a: Record<string, string> = {};
  for (let i = 0; i < list.length; i += 2) a[list[i].replace(/^--/, '')] = list[i + 1];
  const out = resolve(a.out ?? '../analysis/output/teacher-review-sheet.html');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, teacherSheetHtml(Number(a['per-tier'] ?? 3), Number(a.seed ?? 23), feedbackItems()));
  console.log(`Teacher review sheet written to ${out}`);
}

if (process.argv[1] && /teacherSheet\.ts$/.test(process.argv[1])) main();
