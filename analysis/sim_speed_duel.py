"""Speed Duel fairness simulation (evidence for the study design, not study data).

Question: in a single-player study game the shadow bots' answer times on medium
and hard questions are a guess (a classmate's training times x 1.5 or x 2). If
real children are slower or quicker than that guess, would duels against the
bots be easier or harder than duels against classmates, and so blur RQ2?

Each simulated pupil plays a whole study's worth of duels (20) against a shadow
bot of EXACTLY the same ability and speed. A fair rule gives the pupil 50% of the
duels both answer right. Three ways of measuring speed are compared:

  limit   speed = time / time limit (the same clock for everyone)
  own     speed = time / own usual time, learnt from the pupil's own answers only
          (one factor for all tiers, as the game learns it)
  class   speed = time / own usual time, with the slowdown on medium and hard
          questions learnt from all earlier pupils (the game's rule)

It also checks that guessing fast never pays better than solving, for a weak and
a very weak pupil, under the game's coin rule (up to RM30 for a right answer; a
wrong answer loses coins only if it was quicker than usual).

All answer times are assumptions (no pupil data yet): training times are
log-normal around 12 s with a spread of 0.45; a pupil's speed varies by a factor
of exp(N(0, 0.3)) between pupils.

Usage:  python analysis/sim_speed_duel.py [--studies 25] [--pupils 120] [--seed 9] [--out folder]
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np

LIMIT = {1: 30, 2: 45, 3: 60}
MODEL = {1: 1.0, 2: 1.5, 3: 2.0}           # the bots' guess: training time x limit ratio
TIERS, TIER_P = [1, 2, 3], [0.45, 0.40, 0.15]
P_RIGHT = 0.7
COIN = 30
K_POOL, K_OWN = 5, 3                       # the game's CLASS_PRIOR_WEIGHT and SPEED_PRIOR_WEIGHT
SLOWDOWNS = (1.0, 1.3, 1.6, 0.8)           # real children vs the guess, on medium and hard questions


def study(rng: np.random.Generator, off: float, rule: str, pupils: int) -> tuple[int, int]:
    """Ties the pupil won, and ties, over one study of `pupils` pupils playing one after another."""
    pool = {t: [] for t in TIERS}
    wins = ties = 0
    for _ in range(pupils):
        pace_pupil, pace_bot = np.exp(rng.normal(0, .3)), np.exp(rng.normal(0, .3))
        median_pupil = np.median(12 * pace_pupil * np.exp(rng.normal(0, .45, 12)))
        train_bot = 12 * pace_bot * np.exp(rng.normal(0, .45, 12))
        median_bot = np.median(train_bot)
        own: list[float] = []                  # one factor for all tiers, as in the game
        for t in rng.choice(TIERS, size=20, p=TIER_P):
            real = MODEL[t] * (off if t > 1 else 1)
            time_pupil = min(12 * pace_pupil * real * np.exp(rng.normal(0, .45)), LIMIT[t])
            time_bot = min(rng.choice(train_bot) * MODEL[t], LIMIT[t] * .98)
            if rule == "limit":
                r_pupil, r_bot = time_pupil / LIMIT[t], time_bot / LIMIT[t]
            else:
                cls = np.exp(sum(pool[t]) / (len(pool[t]) + K_POOL)) if rule == "class" else 1.0
                mine = np.exp(sum(own) / (len(own) + K_OWN))
                r_pupil = time_pupil / (median_pupil * MODEL[t] * cls * mine)
                r_bot = time_bot / (median_bot * MODEL[t])
                step = np.log(time_pupil / (median_pupil * MODEL[t]))
                pool[t].append(step)
                own.append(step - np.log(cls))
            if rng.random() < P_RIGHT and rng.random() < P_RIGHT:
                ties += 1
                wins += r_pupil < r_bot
    return wins, ties


def coins(right: np.ndarray, ratio: np.ndarray) -> np.ndarray:
    return np.where(right, COIN * np.clip(1 - ratio / 2, 0, 1), -COIN * np.clip(1 - ratio, 0, 1))


def guessing(rng: np.random.Generator, n: int = 300_000) -> list[dict]:
    """Average money per duel for a weak visitor who solves or guesses fast, against a strong owner."""
    gs = {1: (.30, .05), 2: (.25, .10), 3: (.20, .10)}
    usual = {1: 12, 2: 20, 3: 30}
    tier = lambda m: 1 if m < .5 else 2 if m < .8 else 3

    def play(m: float, how: str):
        t = tier(m)
        g, s = gs[t]
        if how == "guess":
            return rng.random(n) < .25, rng.uniform(1.5, 3, n) / usual[t]
        return rng.random(n) < m * (1 - s) + (1 - m) * g, np.exp(rng.normal(0, .45, n))

    rows = []
    for label, m in (("weak (mastery 0.30)", .30), ("very weak (mastery 0.10)", .10)):
        for rent in (30, 75, 120, 240):
            money = {}
            for how in ("solve", "guess"):
                (cv, rv), (co, ro) = play(m, how), play(.85, "solve")
                win = (cv & ~co) | (cv & co & (rv < ro))
                money[how] = float((-np.where(win, 0, rent) + coins(cv, rv)).mean())
            rows.append({"pupil": label, "rent": rent, "solve": money["solve"], "guess": money["guess"]})
    return rows


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--studies", type=int, default=25)
    parser.add_argument("--pupils", type=int, default=120)
    parser.add_argument("--seed", type=int, default=9)
    parser.add_argument("--out", default=str(Path(__file__).resolve().parent / "output" / "simulation"))
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(args.seed)

    lines = ["# Speed Duel fairness simulation", "",
             f"{args.studies} simulated studies of {args.pupils} pupils (seed {args.seed}). Each pupil meets a shadow bot of exactly",
             "the same ability and speed, so a fair rule gives the pupil 50% of the duels both answer right.", "",
             "| Real children on medium/hard vs the bots' guess | Speed vs time limit | Vs own usual time (own answers only) | Vs own usual time + class factor (the game) |",
             "|---|---|---|---|"]
    for off in SLOWDOWNS:
        cells = []
        for rule in ("limit", "own", "class"):
            won = total = 0
            for _ in range(args.studies):
                w, t = study(rng, off, rule, args.pupils)
                won, total = won + w, total + t
            cells.append(f"{won / total:.1%}")
        label = "as guessed" if off == 1 else f"{abs(off - 1):.0%} {'slower' if off > 1 else 'quicker'}"
        lines.append(f"| {label} | " + " | ".join(cells) + " |")
    lines += ["", "## Does guessing fast pay? (average money per duel, weak visitor vs strong owner)", "",
              "| Visitor | Rent (RM) | Solving | Guessing fast | Solving better by |", "|---|---|---|---|---|"]
    for row in guessing(rng):
        lines.append(f"| {row['pupil']} | {row['rent']} | {row['solve']:.1f} | {row['guess']:.1f} | {row['solve'] - row['guess']:+.1f} |")
    lines += ["", "Answer times are assumptions (see the script's header); the study's real times will be in attempts.csv."]
    (out / "speed-duel-summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("Speed Duel simulation written to", out / "speed-duel-summary.md")


if __name__ == "__main__":
    main()
