"""Pre-study simulation, aim 3: can pyBKT recover known parameters from a dataset the size of the study? (plan #19)

Reads the study-sized datasets the simulation wrote (recovery/rep-*.csv, from
BKT-style learners whose true parameters are in rep-*.truth.json), fits
standard BKT per skill with pyBKT on the independent answers, and compares the
fitted values with the truth: bias and RMSE over datasets, and how often a fit
is degenerate (guess or slip above 0.5).

Standard BKT has one guess and one slip per skill, so they are compared with
the truth averaged over the tiers the pupils actually answered.

Usage:  python analysis/sim_recovery.py [--data analysis/output/simulation/recovery] [--datasets 10] [--num-fits 20]
"""
from __future__ import annotations

import argparse
import contextlib
import io
import json
from pathlib import Path

import numpy as np
import pandas as pd

from mathopoly_data import SKILLS, markdown_table


def fit(rows: pd.DataFrame, num_fits: int, seed: int) -> pd.DataFrame:
    from pyBKT.models import Model

    data = pd.DataFrame({"order_id": np.arange(len(rows)), "user_id": rows["pupil"].to_numpy(),
                         "skill_name": rows["skill"].to_numpy(), "correct": rows["correct"].to_numpy()})
    model = Model(seed=seed, num_fits=num_fits, parallel=False)
    with contextlib.redirect_stdout(io.StringIO()):
        model.fit(data=data)
    table = model.params().reset_index()
    return table.pivot_table(index="skill", columns="param", values="value")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--data", default="analysis/output/simulation/recovery")
    parser.add_argument("--datasets", type=int, default=10)
    parser.add_argument("--num-fits", type=int, default=20)
    parser.add_argument("--out", default="analysis/output/simulation")
    args = parser.parse_args()
    files = sorted(Path(args.data).glob("rep-*.csv"))[: args.datasets]
    if not files:
        raise SystemExit(f"No datasets in {args.data}: run the simulation first.")

    records = []
    for i, path in enumerate(files):
        truth = json.loads(path.with_suffix("").with_suffix(".truth.json").read_text())
        rows = pd.read_csv(path)
        rows = rows[rows["independent"] == 1].sort_values(["pupil", "order"], kind="stable")
        fitted = fit(rows, args.num_fits, 100 + i)
        for skill in SKILLS:
            answered = rows[rows["skill"] == skill]["tier"].value_counts(normalize=True)
            true_guess = sum(share * truth["guessSlip"][str(t)]["guess"] for t, share in answered.items())
            true_slip = sum(share * truth["guessSlip"][str(t)]["slip"] for t, share in answered.items())
            got = fitted.loc[skill]
            records.append({
                "dataset": path.stem, "skill": skill, "answers": int((rows["skill"] == skill).sum()),
                "prior_true": truth["startKnown"][skill], "prior_fit": got["prior"],
                "learn_true": truth["learn"], "learn_fit": got["learns"],
                "guess_true": true_guess, "guess_fit": got["guesses"],
                "slip_true": true_slip, "slip_fit": got["slips"],
                "degenerate": bool(got["guesses"] > 0.5 or got["slips"] > 0.5),
            })
        print(f"fitted {path.name} ({i + 1}/{len(files)})", flush=True)

    frame = pd.DataFrame(records)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    frame.to_csv(out / "recovery-fits.csv", index=False)
    summary = []
    for skill in SKILLS + ["All skills"]:
        part = frame if skill == "All skills" else frame[frame["skill"] == skill]
        row = {"skill": skill, "fits": len(part), "degenerate": f"{part['degenerate'].mean():.0%}"}
        for name in ("prior", "learn", "guess", "slip"):
            error = part[f"{name}_fit"] - part[f"{name}_true"]
            row[f"{name} bias"] = round(error.mean(), 3)
            row[f"{name} RMSE"] = round(float(np.sqrt((error ** 2).mean())), 3)
        summary.append(row)
    text = ["# Parameter recovery (pre-study simulation, aim 3)", "",
            f"{len(files)} simulated datasets the size of the study (BKT-style learners, the game's own question selection); "
            f"standard BKT fitted per skill by pyBKT with {args.num_fits} random starts on independent answers.", "",
            markdown_table(pd.DataFrame(summary)), "",
            "Bias is fitted minus true. Guess and slip are compared with the truth averaged over the tiers answered.", ""]
    (out / "recovery-summary.md").write_text("\n".join(text) + "\n", encoding="utf-8")
    print(f"Recovery results written to {out / 'recovery-summary.md'}")


if __name__ == "__main__":
    main()
