// Final scores and each learner's mastery report.

import { GameState, PlayerState, FinalScore, MasteryReport } from '../game.types';
import { SKILL_NAMES } from '../game.constants';
import { calculatePropertyValue, calculateLevelUpValue } from '../board.config';
import { INITIAL_MASTERY } from '../../../bkt/bkt.defaults';
import { checkMastery } from '../../../bkt/bkt.utils';
import { answersAcrossLevels } from '../../../bkt/ladder';

// ---- SCORING ----

export function calculateFinalScores(state: GameState): FinalScore[] {
  const scores: FinalScore[] = state.players.map((p) => {
    const propertyValue = calculatePropertyValue(p.properties);
    const levelUpValue = calculateLevelUpValue(p.properties, state.properties);
    const netWorth = p.money + propertyValue + levelUpValue;

    return {
      playerId: p.id,
      playerName: p.name,
      color: p.color,
      tokenType: p.tokenType,
      isBot: p.isBot,
      cash: p.money,
      propertyValue,
      levelUpValue,
      netWorth,
      totalCorrect: p.totalCorrect,
      totalQuestions: p.totalQuestions,
      rank: 0,
    };
  });

  // Rank by net worth (highest first). Equal net worth shares a rank (1, 1, 3):
  // numbering by position alone gave a tie to whoever sat in the earlier seat.
  scores.sort((a, b) => b.netWorth - a.netWorth);
  scores.forEach((s, i) => {
    s.rank = i > 0 && s.netWorth === scores[i - 1].netWorth ? scores[i - 1].rank : i + 1;
  });

  return scores;
}

export function generateMasteryReport(player: PlayerState): MasteryReport {
  const skills = SKILL_NAMES.map((s) => {
    const mastery = player.masteryStates[s] ?? INITIAL_MASTERY;
    return {
      skillName: s,
      mastery,
      // Answers given in this game. `skillAttempts` also carries earlier
      // sessions, which made a skill not seen today look practised.
      // On the ladder this counts every level, so a level change mid-game does not hide practice.
      totalAttempts: Math.max(0,
        answersAcrossLevels(player.ladder?.[s], player.skillAttempts[s] ?? 0) - (player.skillAttemptsAtStart?.[s] ?? 0)),
      isMastered: checkMastery(mastery),
      // Ladder players: the digit level the estimate belongs to.
      ...(player.ladder?.[s] ? { level: player.ladder[s].level } : {}),
    };
  });

  // Rank only what was actually practised — a skill nobody touched this session
  // is not the player's "weakest", it is simply unmeasured.
  const practised = skills.filter((s) => s.totalAttempts > 0);
  const ranked = [...(practised.length > 0 ? practised : skills)].sort(
    (a, b) => b.mastery - a.mastery
  );

  return {
    playerId: player.id,
    playerName: player.name,
    skills,
    bestSkill: ranked[0].skillName,
    weakestSkill: ranked[ranked.length - 1].skillName,
    overallAccuracy: player.totalQuestions > 0 ? player.totalCorrect / player.totalQuestions : 0,
    totalCorrect: player.totalCorrect,
    totalQuestions: player.totalQuestions,
  };
}
