import { Star } from 'lucide-react';
import type { MasteryReport } from '../types/game.types';
import './LearningReport.css';

/** The model's estimate in words and stars: a raw "11%" reads as failing to a child. */
function level(mastery: number, isMastered: boolean): { stars: 1 | 2 | 3; word: string } {
  if (isMastered) return { stars: 3, word: 'Mastered' };
  if (mastery >= 0.5) return { stars: 2, word: 'Getting better' };
  return { stars: 1, word: 'Learning' };
}

export function LearningReport({ report }: { report: MasteryReport }) {
  const asked = report.totalQuestions ?? report.skills.reduce((sum, skill) => sum + skill.totalAttempts, 0);
  const right = report.totalCorrect ?? Math.round(report.overallAccuracy * asked);

  return (
    <section className="learning-report" aria-labelledby="learning-report-title">
      <header>
        <span>Only you can see this</span>
        <h2 id="learning-report-title">My Learning Report</h2>
        <p>
          {asked > 0
            ? <>Right answers this game: <strong>{right} of {asked}</strong></>
            : 'No questions came up for you this game.'}
        </p>
      </header>
      <div className="learning-report__skills">
        {report.skills.map((skill) => {
          const { stars, word } = level(skill.mastery, skill.isMastered);
          return (
            <article key={skill.skillName} className="learning-skill">
              <div className="learning-skill__heading">
                <strong>{skill.skillName}</strong>
                <span className="learning-skill__stars" role="img" aria-label={`${word}: ${stars} of 3 stars`}>
                  {[1, 2, 3].map((n) => (
                    <Star key={n} size={18} strokeWidth={2.5} aria-hidden="true"
                      className={n <= stars ? 'is-filled' : ''} />
                  ))}
                </span>
              </div>
              <span className="learning-skill__word">{word}</span>
              {skill.level !== undefined && (
                <span className="learning-skill__level">Level {skill.level} of 5 · {skill.level}-digit numbers</span>
              )}
              <small>
                {skill.totalAttempts > 0
                  ? `${skill.totalAttempts} question${skill.totalAttempts === 1 ? '' : 's'} this game`
                  : 'Not asked this game'}
              </small>
            </article>
          );
        })}
      </div>
      <p className="learning-report__next">
        <strong>Next focus:</strong>{' '}
        {report.weakestSkill === report.bestSkill
          ? `keep practising ${report.weakestSkill}.`
          : `practise ${report.weakestSkill} while keeping ${report.bestSkill} fresh.`}
      </p>
    </section>
  );
}
