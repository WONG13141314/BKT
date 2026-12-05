"""RQ1 — How effectively can BKT provide questions of suitable difficulty? (plan #20)

Follows Chapter 3.6.1:
  * Each pupil's right-answer rate on independent answers (in time, no hint)
    in both study games; the training round is left out.
  * Pupils with 10 or more such answers are classified as below, within or
    above the 60-85% target range; the rest are reported but not classified.
  * Sensitivity analyses: timeouts counted as wrong; then hinted answers too.
  * Results by year group, and per skill where a pupil has 5 or more answers.
  * On the ladder: answers and right-answer rate by digit level, and how often
    pupils moved up or down a level during the games (descriptive).
  * Difficulty ratings (one per game: too easy / just right / too hard): do
    pupils within the range answer "just right" more often than those outside
    it, and do the ratings follow the right-answer rate in that game?

Usage:  python analysis/rq1_suitability.py <export.zip or folder> [--out folder]
"""
from __future__ import annotations

import argparse
from pathlib import Path

import pandas as pd
from scipy.stats import fisher_exact

from mathopoly_data import (MIN_ANSWERS, MIN_SKILL_ANSWERS, SKILLS, classify, load_export, markdown_table, wilson)

RULES = {
    "main": "independent answers only (in time, no hint)",
    "timeouts_wrong": "timeouts counted as wrong",
    "timeouts_and_hints_wrong": "timeouts and hinted answers counted as wrong",
}


def game_answers(attempts: pd.DataFrame, rule: str) -> pd.DataFrame:
    """The study-game answers that count under one rule, with `right` as the outcome."""
    games = attempts[attempts["phase"] == "game"].copy()
    hinted = games["hintLevel"] > 0
    if rule == "main":
        kept = games[games["isIndependent"]].copy()
    elif rule == "timeouts_wrong":
        kept = games[~hinted].copy()
    elif rule == "timeouts_and_hints_wrong":
        kept = games.copy()
        kept.loc[kept["hintLevel"] > 0, "isCorrect"] = False
    else:
        raise ValueError(rule)
    kept.loc[kept["timedOut"], "isCorrect"] = False
    kept["right"] = kept["isCorrect"].astype(int)
    return kept


def pupil_rates(answers: pd.DataFrame, participants: pd.DataFrame) -> pd.DataFrame:
    per = answers.groupby("participantCode")["right"].agg(answers="count", right="sum").reset_index()
    everyone = participants[["participantCode", "yearGroup"]].merge(per, on="participantCode", how="left").fillna({"answers": 0, "right": 0})
    everyone[["answers", "right"]] = everyone[["answers", "right"]].astype(int)
    everyone["rate"] = everyone["right"] / everyone["answers"].where(everyone["answers"] > 0)
    everyone["classified"] = everyone["answers"] >= MIN_ANSWERS
    everyone["category"] = [classify(r) if c else "not classified" for r, c in zip(everyone["rate"], everyone["classified"])]
    return everyone


def share_table(rates: pd.DataFrame) -> pd.DataFrame:
    classified = rates[rates["classified"]]
    rows = []
    for category in ("within", "below", "above"):
        p, low, high = wilson(int((classified["category"] == category).sum()), len(classified))
        rows.append({"category": category, "pupils": int((classified["category"] == category).sum()),
                     "share": round(p, 3), "ci95_low": round(low, 3), "ci95_high": round(high, 3)})
    return pd.DataFrame(rows)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("export", help="the study export ZIP, or the folder it was unzipped into")
    parser.add_argument("--out", default="analysis/output/rq1", help="where the results go")
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    data = load_export(args.export)

    report = ["# RQ1: question suitability", "", f"Data: `{args.export}`", ""]
    summary_rows = []
    for rule, description in RULES.items():
        rates = pupil_rates(game_answers(data.attempts, rule), data.participants)
        rates.to_csv(out / f"pupil_rates_{rule}.csv", index=False)
        shares = share_table(rates)
        n_classified = int(rates["classified"].sum())
        within = shares.loc[shares["category"] == "within"].iloc[0]
        summary_rows.append({"rule": description, "pupils": len(rates), "classified": n_classified,
                             "within_share": within["share"], "ci95": f"{within['ci95_low']}-{within['ci95_high']}"})
        if rule == "main":
            report += [f"## Main analysis ({description})", "",
                       f"{len(rates)} pupils; {n_classified} have {MIN_ANSWERS} or more answers and are classified; "
                       f"{len(rates) - n_classified} are reported but not classified.", "",
                       markdown_table(shares), "",
                       f"Median answers per pupil: {rates['answers'].median():.0f} "
                       f"(range {rates['answers'].min()}-{rates['answers'].max()}).", ""]
            main_rates = rates

            # By year group.
            by_year = []
            for year, group in rates[rates["classified"]].groupby("yearGroup"):
                p, low, high = wilson(int((group["category"] == "within").sum()), len(group))
                by_year.append({"year": int(year), "classified": len(group), "within_share": round(p, 3),
                                "ci95": f"{low:.3f}-{high:.3f}", "mean_rate": round(group["rate"].mean(), 3),
                                "above_share": round((group["category"] == "above").mean(), 3)})
            report += ["## By year group", "", markdown_table(pd.DataFrame(by_year)), ""]

            # Per skill, where a pupil has 5 or more answers on it.
            answers = game_answers(data.attempts, rule)
            per_skill = answers.groupby(["participantCode", "skill"])["right"].agg(n="count", right="sum").reset_index()
            per_skill = per_skill[per_skill["n"] >= MIN_SKILL_ANSWERS].copy()
            per_skill["rate"] = per_skill["right"] / per_skill["n"]
            per_skill["category"] = per_skill["rate"].map(classify)
            per_skill.to_csv(out / "pupil_skill_rates.csv", index=False)
            skill_rows = []
            for skill in SKILLS:
                group = per_skill[per_skill["skill"] == skill]
                p, low, high = wilson(int((group["category"] == "within").sum()), len(group))
                skill_rows.append({"skill": skill, "pupils_with_5plus": len(group), "within_share": round(p, 3) if len(group) else "",
                                   "ci95": f"{low:.3f}-{high:.3f}" if len(group) else "", "mean_rate": round(group["rate"].mean(), 3) if len(group) else ""})
            report += ["## Per skill (pupils with 5 or more answers on the skill)", "", markdown_table(pd.DataFrame(skill_rows)), ""]

            # By digit level (ladder data): where the questions were asked, and how often they were answered right.
            if (answers["level"] > 0).any():
                level_rows = []
                for level, group in answers.groupby("level"):
                    p, low, high = wilson(int(group["right"].sum()), len(group))
                    level_rows.append({"level": f"{int(level)}-digit", "answers": len(group), "pupils": group["participantCode"].nunique(),
                                       "right_rate": round(p, 3), "ci95": f"{low:.3f}-{high:.3f}"})
                moves = data.attempts[data.attempts["phase"] == "game"]
                up = int((moves["levelAfter"] > moves["level"]).sum())
                down = int((moves["levelAfter"] < moves["level"]).sum())
                report += ["## By digit level (in-game answers)", "",
                           "Answers pooled over pupils (not independent; descriptive only).", "",
                           markdown_table(pd.DataFrame(level_rows)), "",
                           f"Level moves during the games: {up} up, {down} down.", ""]

    report += ["## Sensitivity analyses", "", markdown_table(pd.DataFrame(summary_rows)), ""]

    # Difficulty ratings (one per game) against the pupil's classification.
    ratings = data.feedback[["participantCode", "gameId", "difficultyRating"]].rename(columns={"difficultyRating": "rating"}).dropna(subset=["rating"])
    # Each game's own right-answer rate, to see whether the ratings follow it.
    per_game = game_answers(data.attempts, "main").groupby(["participantCode", "gameId"])["right"].agg(game_answers="count", game_rate="mean").reset_index()
    rated_games = ratings.merge(per_game, on=["participantCode", "gameId"], how="left")
    by_rating = rated_games.groupby("rating")["game_rate"].agg(games="count", mean_rate="mean").reindex(["TOO_EASY", "JUST_RIGHT", "TOO_HARD"]).reset_index()
    by_rating["mean_rate"] = by_rating["mean_rate"].round(3)
    ratings = ratings.merge(main_rates[["participantCode", "category"]], on="participantCode")
    ratings = ratings[ratings["category"] != "not classified"]
    crosstab = pd.crosstab(ratings["category"], ratings["rating"]).reindex(columns=["TOO_EASY", "JUST_RIGHT", "TOO_HARD"], fill_value=0)
    inside = ratings[ratings["category"] == "within"]
    outside = ratings[ratings["category"] != "within"]
    table = [[int((inside["rating"] == "JUST_RIGHT").sum()), int((inside["rating"] != "JUST_RIGHT").sum())],
             [int((outside["rating"] == "JUST_RIGHT").sum()), int((outside["rating"] != "JUST_RIGHT").sum())]]
    odds, p_value = fisher_exact(table) if min(sum(table[0]), sum(table[1])) > 0 else (float("nan"), float("nan"))
    share_in = table[0][0] / max(1, sum(table[0]))
    share_out = table[1][0] / max(1, sum(table[1]))
    report += ["## Difficulty ratings", "",
               "Each game's rating from a classified pupil, by the pupil's overall category:", "",
               markdown_table(crosstab.reset_index()), "",
               "The right-answer rate in the rated game, by the rating given (a check that the ratings make sense):", "",
               markdown_table(by_rating), "",
               f"'Just right' was chosen in {share_in:.1%} of ratings from pupils within the range and "
               f"{share_out:.1%} from pupils outside it (Fisher's exact test: odds ratio {odds:.2f}, p = {p_value:.3f}). "
               "Ratings from one pupil are not independent, so read this p-value as descriptive.", ""]
    crosstab.to_csv(out / "ratings_by_category.csv")

    pd.DataFrame(summary_rows).to_csv(out / "summary.csv", index=False)
    (out / "rq1_report.md").write_text("\n".join(report) + "\n", encoding="utf-8")
    print(f"RQ1 results written to {out / 'rq1_report.md'}")


if __name__ == "__main__":
    main()
