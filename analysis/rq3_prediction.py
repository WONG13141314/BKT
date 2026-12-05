"""RQ3 — Can gameplay data evaluate BKT's predictions and refine its parameters? (plan #22)

Follows Chapter 3.6.3:
  1. Replay: every pupil's answers are replayed under the game's own rules
     (the training round from the starting value, then each game from the
     training snapshot; only evidence updates mastery). Replayed with the
     game's frozen parameters, this must reproduce the predictions the game
     logged before each answer; the script stops if it does not.
  2. Refined parameters: standard BKT per skill fitted by EM in pyBKT
     (Badrinath et al., 2021) with 20 random starts; and a variant with a
     guess and slip per tier (KT-IDEM), kept only if it predicts better on
     held-out pupils. Guess or slip above 0.5 is flagged as degenerate.
  3. Evaluation: five-fold cross-validation by pupil. Held-out pupils are
     predicted by the replay with the fold's refined parameters, and with the
     original ones. AUC and RMSE over all pooled predictions, beside a
     baseline that predicts each skill's average right-answer rate. Refined
     parameters count as better only if the pupil-level bootstrap 95% interval
     of the AUC difference lies above zero.
  4. Selection check (Objective 3: do refined parameters improve question
     suitability?). The game's tier rules are replayed question by question.
     With the frozen parameters they must choose exactly the tiers the game
     asked (a check that the replay copies the rules). With the refined
     parameters they show how many in-game questions would change tier, and
     whether the predicted success of the questions moves into 60-85%.
  5. Carry-over (ladder data only). The share k of the level below that a new
     level starts from is estimated by maximum likelihood: the game's replay
     with the frozen BKT values predicts the answers on carried-over levels for
     each k on a grid (0 to 1), and the k with the lowest log loss is kept, with
     a pupil-bootstrap 95% interval. k = 0 means a new level starts from the
     beginner prior; k = 1, from the full estimate of the level below.
  6. Sensitivity (--sensitivity): timeouts counted as wrong answers; hinted
     answers counted as wrong; very fast answers (rapid guesses, below 10% of
     the mean answer time for that tier: Wise & Ma's normative threshold) left
     out, since a Speed Duel could tempt a rushed guess.

On the ladder (level column filled) every digit level has its own estimate,
as in the game; level moves are taken from the log (levelAfter).

Usage:  python analysis/rq3_prediction.py <export.zip or folder> [--out folder]
        [--num-fits 20] [--folds 5] [--bootstrap 1000] [--sensitivity]
"""
from __future__ import annotations

import argparse
import contextlib
import io
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

from mathopoly_data import (CARRY_OVER, CLAMP, GUESS_SLIP, INITIAL_MASTERY, LEARN, SKILLS, bkt_update, carry_over, load_export,
                            markdown_table, tiers_at)

ORIGINAL = {skill: {"prior": INITIAL_MASTERY, "learn": LEARN, "gs": dict(GUESS_SLIP)} for skill in SKILLS}
RULES = {
    "main": "independent answers only (in time, no hint)",
    "timeouts_wrong": "timeouts counted as wrong answers",
    "hints_wrong": "hinted answers counted as wrong answers",
    "rapid_excluded": "independent answers, leaving out rapid guesses (< 10% of the tier's mean time)",
}

RAPID_SHARE = 0.10


def rapid_guesses(attempts: pd.DataFrame) -> pd.Series:
    """Answers given in under 10% of the mean answer time for their tier (Wise & Ma, 2012)."""
    answered = attempts[~attempts["timedOut"] & attempts["timeMs"].notna()]
    mean_time = answered.groupby("difficulty")["timeMs"].mean()
    threshold = attempts["difficulty"].map(mean_time) * RAPID_SHARE
    return (~attempts["timedOut"]) & attempts["timeMs"].notna() & (attempts["timeMs"] < threshold)


def with_evidence(attempts: pd.DataFrame, rule: str) -> pd.DataFrame:
    """Mark which answers are evidence under a rule, and their outcome (1 right, 0 wrong)."""
    a = attempts.copy()
    hinted = a["hintLevel"] > 0
    if rule == "main":
        a["evidence"] = a["isIndependent"]
        a["outcome"] = a["isCorrect"].astype(int)
    elif rule == "timeouts_wrong":
        a["evidence"] = ~hinted
        a["outcome"] = (a["isCorrect"] & ~a["timedOut"]).astype(int)
    elif rule == "hints_wrong":
        a["evidence"] = ~a["timedOut"]
        a["outcome"] = (a["isCorrect"] & ~hinted).astype(int)
    elif rule == "rapid_excluded":
        a["evidence"] = a["isIndependent"] & ~rapid_guesses(a)
        a["outcome"] = a["isCorrect"].astype(int)
    else:
        raise ValueError(rule)
    return a


class Meters:
    """One estimate and answer count per (skill, level), as the ladder keeps them.

    Level 0 is the original three tiers (one estimate per skill). A level is
    reached by the move the game logged (levelAfter): moving up starts the new
    level from a share k of the level below (carry-over, once per level climbed), moving down to a level
    never seen starts it from the prior; a level seen before resumes where it was.
    """

    def __init__(self, params: dict, k: float):
        self.params, self.k = params, k
        self.p: dict = {}
        self.n: dict = {}
        self.carried: set = set()
        self.current = {skill: None for skill in SKILLS}

    def copy(self) -> "Meters":
        other = Meters(self.params, self.k)
        other.p, other.n, other.carried, other.current = dict(self.p), dict(self.n), set(self.carried), dict(self.current)
        return other

    def at(self, skill: str, level: int) -> tuple:
        key = (skill, level)
        if key not in self.p:
            # Clamped as the game clamps every estimate (a refit can put the prior at 0).
            self.p[key], self.n[key] = min(CLAMP[1], max(CLAMP[0], self.params[skill]["prior"])), 0
        return key

    def move(self, skill: str, level: int, after: int) -> None:
        """Apply the logged level change after an answer."""
        self.current[skill] = after
        if after == level:
            return
        new = (skill, after)
        if new not in self.p:
            prior = min(CLAMP[1], max(CLAMP[0], self.params[skill]["prior"]))
            # A climb carries the estimate once per level (placement can climb two at once).
            p = self.p[(skill, level)]
            for _ in range(max(0, after - level)):
                p = carry_over(p, self.k, prior)
            self.p[new] = p if after > level else prior
            self.n[new] = 0
            if after > level:
                self.carried.add(new)

    def now(self, skill: str) -> tuple:
        """The skill's current level's estimate and answer count."""
        level = self.current[skill] if self.current[skill] is not None else 0
        key = (skill, level)
        return self.p.get(key, self.params[skill]["prior"]), self.n.get(key, 0)

    def gate(self, skill: str) -> int:
        """The answer count that unlocks harder tiers: the skill's answers on every level."""
        return sum(n for (s, _), n in self.n.items() if s == skill)


def replay(params: dict, pupil: pd.DataFrame, k: float = CARRY_OVER, carried: np.ndarray | None = None) -> tuple[np.ndarray, dict]:
    """The game's predictions for one pupil's answers, in order, and the training snapshot.

    The training round starts from each skill's starting value; every game starts
    again from the training snapshot, as a study game does. Each digit level has
    its own estimate (see Meters). If `carried` is given, it marks the answers
    on a level that was started by carry-over (the answers that tell us about k).
    """
    meters = Meters(params, k)
    predictions = np.empty(len(pupil))
    snapshot = None
    game_ids = list(dict.fromkeys(pupil.loc[pupil["phase"] == "game", "gameId"]))
    blocks = [pupil.index[pupil["phase"] == "training"]] + [pupil.index[pupil["gameId"] == g] for g in game_ids]
    positions = {index: i for i, index in enumerate(pupil.index)}
    for b, block in enumerate(blocks):
        if b == 1:
            snapshot = meters.copy()
        if b >= 1:
            meters = snapshot.copy()
        for index in block:
            row = pupil.loc[index]
            skill, level = row["skill"], int(row["level"])
            key = meters.at(skill, level)
            guess, slip = tier_gs(params[skill], int(row["difficulty"]))
            current = meters.p[key]
            predictions[positions[index]] = current * (1 - slip) + (1 - current) * guess
            if carried is not None:
                carried[positions[index]] = key in meters.carried
            if row["evidence"]:
                meters.p[key] = bkt_update(current, bool(row["outcome"]), guess, slip, params[skill]["learn"])
                meters.n[key] += 1
            meters.move(skill, level, int(row["levelAfter"]))
    end = snapshot if snapshot is not None else meters
    return predictions, {skill: end.now(skill)[0] for skill in SKILLS}


# ---- The game's tier rules (backend/src/bkt/bkt.selector.ts) ----
BAND_MEDIUM, BAND_HARD = 0.50, 0.80
MIN_ATTEMPTS_MEDIUM, MIN_ATTEMPTS_HARD = 2, 5
TARGET = (0.60, 0.85)


def choose_tier(skill: str, context: str, mastery: dict, attempts: dict, previous: int | None, failures: int, level: int = 0) -> int:
    """The tier the game gives for this skill now, in the selector's order of rules.

    `mastery` and `attempts` are each skill's current-level values; on the ladder
    the tier is kept inside the level last (levels 1 and 2 have two tiers).
    """
    m, n = mastery[skill], attempts[skill]
    tier = 1 if m < BAND_MEDIUM else 2 if m < BAND_HARD else 3
    if n < MIN_ATTEMPTS_MEDIUM:
        tier = 1
    elif n < MIN_ATTEMPTS_HARD and tier > 2:
        tier = 2
    if context == "JAIL_ESCAPE":
        tier = max(1, tier - 1)
    if failures >= 2:
        tier = 1
    if skill == "Division":
        ready = min(mastery["Multiplication"], mastery["Subtraction"])
        evidence = min(attempts["Multiplication"], attempts["Subtraction"])
        if ready < 0.35 or evidence < 2:
            tier = 1
        elif ready < 0.65 or evidence < 5:
            tier = min(tier, 2)
    if previous is not None:
        tier = min(tier, previous + 1)
    if level:
        tier = min(tier, tiers_at(level))
    return tier


def replay_selection(params: dict, pupil: pd.DataFrame, k: float = CARRY_OVER) -> list[dict]:
    """For each in-game question: the tier these parameters would choose, and the predicted success.

    The skill and digit level are kept as asked (only the tier is re-chosen), and
    mastery follows the pupil's real answers. Each game starts from the training
    snapshot, with no earlier tier and no run of wrong answers, as a study game does.
    """
    meters = Meters(params, k)
    for _, row in pupil[pupil["phase"] == "training"].iterrows():
        skill, level = row["skill"], int(row["level"])
        key = meters.at(skill, level)
        guess, slip = tier_gs(params[skill], int(row["difficulty"]))
        if row["evidence"]:
            meters.p[key] = bkt_update(meters.p[key], bool(row["outcome"]), guess, slip, params[skill]["learn"])
            meters.n[key] += 1
        meters.move(skill, level, int(row["levelAfter"]))
    snapshot = meters
    out = []
    for game_id in dict.fromkeys(pupil.loc[pupil["phase"] == "game", "gameId"]):
        meters = snapshot.copy()
        previous: dict = {}
        failures = {s: 0 for s in SKILLS}
        for _, row in pupil[pupil["gameId"] == game_id].iterrows():
            skill, asked, level = row["skill"], int(row["difficulty"]), int(row["level"])
            key = meters.at(skill, level)
            meters.current[skill] = level
            mastery = {s: meters.now(s)[0] for s in SKILLS}
            attempts = {s: meters.gate(s) for s in SKILLS}
            chosen = choose_tier(skill, row["context"], mastery, attempts, previous.get(skill), failures[skill], level)
            predict = lambda tier: (lambda g, s: mastery[skill] * (1 - s) + (1 - mastery[skill]) * g)(*tier_gs(params[skill], tier))
            out.append({"participantCode": row["participantCode"], "level": level, "asked": asked, "chosen": chosen,
                        "predicted_asked": predict(asked), "predicted_chosen": predict(chosen)})
            previous[skill] = chosen
            if row["evidence"]:
                guess, slip = tier_gs(params[skill], asked)
                meters.p[key] = bkt_update(meters.p[key], bool(row["outcome"]), guess, slip, params[skill]["learn"])
                meters.n[key] += 1
                failures[skill] = 0 if row["outcome"] else failures[skill] + 1
            if int(row["levelAfter"]) != level:
                failures[skill] = 0
            meters.move(skill, level, int(row["levelAfter"]))
    return out


def selection_all(params: dict, attempts: pd.DataFrame) -> pd.DataFrame:
    return pd.DataFrame([r for _, pupil in attempts.groupby("participantCode", sort=False) for r in replay_selection(params, pupil)])


def tier_gs(skill_params: dict, tier: int) -> tuple[float, float]:
    gs = skill_params["gs"]
    if tier in gs:
        return gs[tier]
    known = list(gs.values())
    return (float(np.mean([g for g, _ in known])), float(np.mean([s for _, s in known])))


def replay_all(params: dict, attempts: pd.DataFrame, k: float = CARRY_OVER) -> pd.Series:
    out = pd.Series(np.nan, index=attempts.index)
    for _, pupil in attempts.groupby("participantCode", sort=False):
        predictions, _ = replay(params, pupil, k)
        out.loc[pupil.index] = predictions
    return out


def carried_rows(attempts: pd.DataFrame, k: float = CARRY_OVER) -> pd.Series:
    """True for answers on a level that was started by carry-over."""
    out = pd.Series(False, index=attempts.index)
    for _, pupil in attempts.groupby("participantCode", sort=False):
        mark = np.zeros(len(pupil), dtype=bool)
        replay(ORIGINAL, pupil, k, mark)
        out.loc[pupil.index] = mark
    return out


K_GRID = np.round(np.arange(0.0, 1.0001, 0.05), 2)


def estimate_carry_over(attempts: pd.DataFrame, reps: int, seed: int) -> tuple[pd.DataFrame, float, float, float, int, int]:
    """k by maximum likelihood on the answers it affects, with a pupil-bootstrap 95% interval.

    Only answers on a level started by carry-over depend on k. For each k on a
    grid the game's own replay (frozen BKT values) predicts them; the k with the
    lowest log loss (the highest likelihood) is the estimate.
    """
    mask = carried_rows(attempts) & attempts["evidence"]
    pupils = attempts.loc[mask, "participantCode"]
    y = attempts.loc[mask, "outcome"].to_numpy()
    losses = []
    for k in K_GRID:
        p = np.clip(replay_all(ORIGINAL, attempts, float(k))[mask].to_numpy(), 1e-6, 1 - 1e-6)
        losses.append(-(y * np.log(p) + (1 - y) * np.log(1 - p)))
    losses = np.array(losses)
    if losses.shape[1] == 0:
        return pd.DataFrame(), float("nan"), float("nan"), float("nan"), 0, 0
    # Per-pupil sums, so a bootstrap resample is a weighted sum.
    codes = pd.Index(pupils.unique())
    member = codes.get_indexer(pupils)
    per_pupil = np.zeros((len(K_GRID), len(codes)))
    np.add.at(per_pupil.T, member, losses.T)
    counts = np.bincount(member, minlength=len(codes))
    mean_loss = per_pupil.sum(axis=1) / counts.sum()
    best = float(K_GRID[int(np.argmin(mean_loss))])
    rng = np.random.default_rng(seed)
    draws = []
    for _ in range(reps):
        weight = np.bincount(rng.integers(0, len(codes), len(codes)), minlength=len(codes))
        draws.append(K_GRID[int(np.argmin(per_pupil @ weight / max(1, counts @ weight)))])
    low, high = np.percentile(draws, [2.5, 97.5]) if draws else (float("nan"), float("nan"))
    table = pd.DataFrame({"k": K_GRID, "log loss": np.round(mean_loss, 4)})
    return table, best, float(low), float(high), int(mask.sum()), len(codes)


def fit_pybkt(attempts: pd.DataFrame, tiered: bool, num_fits: int, seed: int) -> dict:
    """Fit BKT per skill on the evidence rows, in time order. Returns parameters in replay form."""
    from pyBKT.models import Model

    rows = attempts[attempts["evidence"]]
    data = pd.DataFrame({
        "order_id": np.arange(len(rows)),
        # Each digit level has its own estimate, so its answers form their own
        # sequence; guess, slip and learning are shared across the levels.
        "user_id": (rows["participantCode"].astype(str) + "|L" + rows["level"].astype(str)).to_numpy(),
        "skill_name": rows["skill"].to_numpy(),
        "correct": rows["outcome"].to_numpy(),
        "difficulty": rows["difficulty"].astype(str).to_numpy(),
    })
    model = Model(seed=seed, num_fits=num_fits, parallel=False)
    with contextlib.redirect_stdout(io.StringIO()):
        if tiered:
            model.fit(data=data, multigs="difficulty")
        else:
            model.fit(data=data)
    table = model.params().reset_index()
    params = {}
    for skill in SKILLS:
        part = table[table["skill"] == skill]
        if part.empty:
            params[skill] = ORIGINAL[skill]
            continue
        value = lambda name: part.loc[part["param"] == name, ["class", "value"]]
        guesses = value("guesses")
        slips = value("slips")
        if tiered:
            gs = {int(c): (float(g), float(slips.loc[slips["class"] == c, "value"].iloc[0])) for c, g in zip(guesses["class"], guesses["value"])}
        else:
            gs = {tier: (float(guesses["value"].iloc[0]), float(slips["value"].iloc[0])) for tier in (1, 2, 3)}
        params[skill] = {"prior": float(value("prior")["value"].iloc[0]), "learn": float(value("learns")["value"].iloc[0]), "gs": gs}
    return params


def degenerate(params: dict) -> list[str]:
    """Guess or slip above 0.5 (Baker et al., 2008). One line per distinct value, so standard BKT is listed once."""
    found = []
    for skill, p in params.items():
        pairs = p["gs"]
        if len(set(pairs.values())) == 1:
            g, s = next(iter(pairs.values()))
            if g > 0.5 or s > 0.5:
                found.append(f"{skill}: guess {g:.2f}, slip {s:.2f}")
            continue
        found += [f"{skill} tier {tier}: guess {g:.2f}, slip {s:.2f}" for tier, (g, s) in sorted(pairs.items()) if g > 0.5 or s > 0.5]
    return found


def rmse(y: np.ndarray, p: np.ndarray) -> float:
    return float(np.sqrt(np.mean((y - p) ** 2)))


def cross_validate(attempts: pd.DataFrame, folds: int, num_fits: int, seed: int, variants: list[bool]) -> tuple[pd.DataFrame, dict]:
    """Held-out predictions for every evidence row, from each variant, the original parameters and the baseline."""
    pupils = np.array(sorted(attempts["participantCode"].unique()))
    rng = np.random.default_rng(seed)
    rng.shuffle(pupils)
    fold_of = {p: i % folds for i, p in enumerate(pupils)}
    original = replay_all(ORIGINAL, attempts)
    held = []
    flags: dict = {"standard": [], "tiered": []}
    for k in range(folds):
        test_mask = attempts["participantCode"].map(fold_of) == k
        train, test = attempts[~test_mask], attempts[test_mask]
        result = pd.DataFrame({
            "participantCode": test["participantCode"], "skill": test["skill"], "evidence": test["evidence"],
            "outcome": test["outcome"], "original": original[test.index],
        })
        skill_mean = train[train["evidence"]].groupby("skill")["outcome"].mean()
        result["baseline"] = test["skill"].map(skill_mean).fillna(train[train["evidence"]]["outcome"].mean())
        for tiered in variants:
            name = "tiered" if tiered else "standard"
            params = fit_pybkt(train, tiered, num_fits, seed + k)
            flags[name] += [f"fold {k + 1}: {d}" for d in degenerate(params)]
            result[name] = replay_all(params, test)
        held.append(result)
    pooled = pd.concat(held)
    return pooled[pooled["evidence"]], flags


def bootstrap_auc_difference(frame: pd.DataFrame, refined: str, reps: int, seed: int) -> tuple[float, float, float]:
    """AUC(refined) - AUC(original), with a 95% percentile interval from resampling pupils."""
    rng = np.random.default_rng(seed)
    groups = {p: g for p, g in frame.groupby("participantCode")}
    names = list(groups)
    point = roc_auc_score(frame["outcome"], frame[refined]) - roc_auc_score(frame["outcome"], frame["original"])
    diffs = []
    for _ in range(reps):
        sample = pd.concat([groups[n] for n in rng.choice(names, size=len(names), replace=True)])
        if sample["outcome"].nunique() < 2:
            continue
        diffs.append(roc_auc_score(sample["outcome"], sample[refined]) - roc_auc_score(sample["outcome"], sample["original"]))
    low, high = np.percentile(diffs, [2.5, 97.5])
    return float(point), float(low), float(high)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("export")
    parser.add_argument("--out", default="analysis/output/rq3")
    parser.add_argument("--num-fits", type=int, default=20)
    parser.add_argument("--folds", type=int, default=5)
    parser.add_argument("--bootstrap", type=int, default=1000)
    parser.add_argument("--seed", type=int, default=2027)
    parser.add_argument("--sensitivity", action="store_true", help="also run the two sensitivity analyses")
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    data = load_export(args.export)
    attempts = data.attempts[data.attempts["skill"].isin(SKILLS)].copy()

    report = ["# RQ3: prediction accuracy and parameter refinement", "", f"Data: `{args.export}`",
              f"pyBKT EM with {args.num_fits} random starts; {args.folds}-fold cross-validation by pupil; "
              f"{args.bootstrap} pupil bootstrap resamples.", ""]

    # 1. The replay must reproduce what the game logged.
    main_rows = with_evidence(attempts, "main")
    replayed = replay_all(ORIGINAL, main_rows)
    logged = main_rows["predictedPCorrect"].astype(float)
    gap = float((replayed - logged).abs().max())
    snap_gaps = []
    for code, pupil in main_rows.groupby("participantCode", sort=False):
        _, snapshot = replay(ORIGINAL, pupil)
        row = data.snapshots[data.snapshots["participantCode"] == code]
        if not row.empty:
            snap_gaps += [abs(snapshot[s] - float(row[f"mastery_{s}"].iloc[0])) for s in SKILLS if not pd.isna(row[f"mastery_{s}"].iloc[0])]
    snap_gap = max(snap_gaps) if snap_gaps else float("nan")
    report += ["## 1. Replay check", "",
               f"Largest gap between replayed and logged predictions: {gap:.2e} over {len(main_rows)} answers; "
               f"largest gap to the saved training snapshots: {snap_gap:.2e}.", ""]
    if not gap < 1e-6:
        (out / "rq3_report.md").write_text("\n".join(report + ["**Replay check FAILED: stopping.**"]) + "\n", encoding="utf-8")
        raise SystemExit(f"Replay does not reproduce the logged predictions (largest gap {gap}).")

    # 1b. How much carries over to a new level (ladder data only).
    if (main_rows["level"] > 0).any():
        k_table, k_best, k_low, k_high, k_answers, k_pupils = estimate_carry_over(main_rows, args.bootstrap, args.seed)
        if k_answers:
            k_table.to_csv(out / "carry_over.csv", index=False)
            report += ["## 1b. Carry-over between levels", "",
                       f"{k_answers} independent answers from {k_pupils} pupils were on a level started by carry-over "
                       f"(the game used k = {CARRY_OVER}).", "",
                       f"Estimated k (lowest log loss): **{k_best:.2f}**, 95% pupil-bootstrap interval {k_low:.2f} to {k_high:.2f}.", "",
                       markdown_table(k_table), ""]
        else:
            report += ["## 1b. Carry-over between levels", "", "No answers on a level started by carry-over.", ""]

    summaries = []
    if args.sensitivity:
        flagged = int(rapid_guesses(attempts).sum())
        report += [f"Rapid guesses (for the sensitivity analysis): {flagged} of {len(attempts)} answers "
                   f"were under {RAPID_SHARE:.0%} of their tier's mean answer time.", ""]
    for rule in (["main", "timeouts_wrong", "hints_wrong", "rapid_excluded"] if args.sensitivity else ["main"]):
        rows = with_evidence(attempts, rule)
        variants = [False, True] if rule == "main" else [False]
        held, flags = cross_validate(rows, args.folds, args.num_fits, args.seed, variants)
        held.to_csv(out / f"heldout_predictions_{rule}.csv", index=False)
        y = held["outcome"].to_numpy()
        scores = {name: (roc_auc_score(y, held[name]), rmse(y, held[name].to_numpy()))
                  for name in ["original", "baseline"] + [("tiered" if t else "standard") for t in variants]}
        best = "standard"
        if "tiered" in scores and scores["tiered"][0] > scores["standard"][0]:
            best = "tiered"
        point, low, high = bootstrap_auc_difference(held, best, args.bootstrap, args.seed)
        verdict = "better" if low > 0 else "not shown to be better"
        summaries.append({"rule": RULES[rule], "answers": len(held), **{f"AUC {k}": round(v[0], 3) for k, v in scores.items()},
                          **{f"RMSE {k}": round(v[1], 3) for k, v in scores.items()}, "kept": best,
                          "AUC gain (95% CI)": f"{point:+.3f} ({low:+.3f} to {high:+.3f})", "verdict": verdict})
        if rule == "main":
            table = pd.DataFrame([{"model": k, "AUC": round(v[0], 3), "RMSE": round(v[1], 3)} for k, v in scores.items()])
            report += ["## 2. Held-out prediction (main analysis)", "", markdown_table(table), "",
                       f"The per-tier variant is {'kept' if best == 'tiered' else 'not kept'}: its held-out AUC "
                       f"({scores['tiered'][0]:.3f}) {'beats' if best == 'tiered' else 'does not beat'} standard BKT ({scores['standard'][0]:.3f}).", "",
                       f"Refined ({best}) minus original AUC: {point:+.3f}, 95% CI {low:+.3f} to {high:+.3f}: the refined "
                       f"parameters are **{verdict}**.", "",
                       "Degenerate fits (guess or slip above 0.5) in the folds: "
                       + ("; ".join(flags["standard"] + flags["tiered"]) or "none") + ".", ""]
            # Parameters from all the data, reported with caution (Slater & Baker, 2018).
            final = fit_pybkt(rows, best == "tiered", args.num_fits, args.seed)
            param_rows = []
            for skill in SKILLS:
                p = final[skill]
                for tier, (g, s) in sorted(p["gs"].items()):
                    param_rows.append({"skill": skill, "tier": tier if best == "tiered" else "all", "prior": round(p["prior"], 3),
                                       "learn": round(p["learn"], 3), "guess": round(g, 3), "slip": round(s, 3)})
                    if best != "tiered":
                        break
            params_frame = pd.DataFrame(param_rows)
            params_frame.to_csv(out / "refined_parameters.csv", index=False)
            report += ["## 3. Refined parameters from all pupils", "",
                       "With this many pupils the values are unstable (Slater & Baker, 2018); report them with caution.", "",
                       markdown_table(params_frame), "",
                       "Degenerate values: " + ("; ".join(degenerate(final)) or "none") + ".", ""]

            # 4. Would the refined parameters choose more suitable questions?
            check = selection_all(ORIGINAL, rows)
            mismatched = int((check["chosen"] != check["asked"]).sum())
            refined = selection_all(final, rows)
            refined.to_csv(out / "selection_check.csv", index=False)
            within = lambda p: float(((p >= TARGET[0]) & (p <= TARGET[1])).mean())
            changed = float((refined["chosen"] != refined["asked"]).mean())
            moves = pd.crosstab(refined["asked"], refined["chosen"]).rename_axis(index="asked tier", columns="refined tier")
            selection_table = pd.DataFrame([
                {"questions": "as the game asked them", "mean predicted success": round(refined["predicted_asked"].mean(), 3),
                 "share predicted within 60-85%": round(within(refined["predicted_asked"]), 3)},
                {"questions": "as the refined parameters would choose", "mean predicted success": round(refined["predicted_chosen"].mean(), 3),
                 "share predicted within 60-85%": round(within(refined["predicted_chosen"]), 3)},
            ])
            report += ["## 4. Selection check", "",
                       f"Tier replay with the frozen parameters chose the tier the game asked for {len(check) - mismatched} of "
                       f"{len(check)} in-game questions" + (" (the replay copies the game's rules)." if mismatched == 0
                                                             else f"; **{mismatched} differ, so read this section with care.**"), "",
                       f"With the refined parameters, {changed:.1%} of the {len(refined)} in-game questions would have had a different tier "
                       "(same skill; only the tier re-chosen):", "",
                       markdown_table(moves.reset_index()), "",
                       "Predicted success, judged by the refined model:", "",
                       markdown_table(selection_table), "",
                       "This judges both sets of questions with the refined model, so it shows what the refined parameters "
                       "would change, and is only as good as their predictions (section 2).", ""]

    report += ["## 5. Summary" + (" with sensitivity analyses" if args.sensitivity else ""), "", markdown_table(pd.DataFrame(summaries)), ""]
    pd.DataFrame(summaries).to_csv(out / "summary.csv", index=False)
    (out / "rq3_report.md").write_text("\n".join(report) + "\n", encoding="utf-8")
    print(f"RQ3 results written to {out / 'rq3_report.md'}")


if __name__ == "__main__":
    main()
