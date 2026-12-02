"""End-to-end check of every analysis script, on synthetic data.

Builds a small simulation and a synthetic study export (the same format as the
researcher's download), then runs the RQ1, RQ2, RQ3, recovery and teacher-sheet
scripts on them and checks the key results. Takes about five minutes.

Run:  python analysis/tests/test_pipeline.py      (or: npm run analysis:check)
"""
from __future__ import annotations

import csv
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ANALYSIS = ROOT / "analysis"
BACKEND = ROOT / "backend"
NPX = "npx.cmd" if os.name == "nt" else "npx"


def rscript() -> str:
    found = os.environ.get("RSCRIPT") or shutil.which("Rscript")
    if found:
        return found
    for base in (Path("C:/Program Files/R"), Path.home() / "AppData/Local/Programs/R"):
        for candidate in sorted(base.glob("R-*/bin/Rscript.exe"), reverse=True):
            return str(candidate)
    raise unittest.SkipTest("Rscript not found: install R, or set RSCRIPT")


def run(*command: str, cwd: Path = ROOT) -> str:
    result = subprocess.run(list(command), cwd=cwd, capture_output=True, text=True)
    if result.returncode != 0:
        raise AssertionError(f"{' '.join(command)} failed:\n{result.stdout}\n{result.stderr}")
    return result.stdout


def rows(path: Path) -> list[dict]:
    with open(path, newline="", encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


class AnalysisPipeline(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = Path(tempfile.mkdtemp(prefix="mathopoly-analysis-"))
        cls.export = cls.tmp / "export"
        run(NPX, "tsx", "src/simulation/syntheticStudy.ts", "--pupils", "120", "--seed", "4242", "--out", str(cls.export), cwd=BACKEND)
        cls.sim = cls.tmp / "simulation"
        run(NPX, "tsx", "src/simulation/simulate.ts", "--reps", "2", "--grid-reps", "1", "--recovery", "1",
            "--mix-games", "20", "--out", str(cls.sim), cwd=BACKEND)

    @classmethod
    def tearDownClass(cls) -> None:
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_export_has_every_file(self) -> None:
        for name in ("participants", "groups", "group_changes", "games", "game_players", "attempts", "snapshots", "feedback"):
            self.assertTrue((self.export / f"{name}.csv").exists(), name)
        self.assertIn("SYNTHETIC TEST DATA", (self.export / "README.txt").read_text(encoding="utf-8"))

    def test_rq1(self) -> None:
        out = self.tmp / "rq1"
        run(sys.executable, str(ANALYSIS / "rq1_suitability.py"), str(self.export), "--out", str(out))
        summary = rows(out / "summary.csv")
        self.assertEqual(len(summary), 3)
        main = summary[0]
        self.assertGreaterEqual(int(main["classified"]), 100)
        self.assertTrue(0.2 < float(main["within_share"]) < 0.8)
        self.assertIn("## Difficulty ratings", (out / "rq1_report.md").read_text(encoding="utf-8"))

    def test_rq2_finds_the_built_in_mode_effect(self) -> None:
        out = self.tmp / "rq2"
        run(rscript(), str(ANALYSIS / "rq2_engagement.R"), str(self.export), str(out))
        main = rows(out / "summary.csv")[0]
        # The synthetic data has classmates +0.25 on the latent scale; rounding to whole faces shrinks it a little.
        self.assertTrue(0.05 < float(main["estimate"]) < 0.5, main)
        self.assertGreater(float(main["ci_high"]), float(main["ci_low"]))
        report = (out / "rq2_report.md").read_text(encoding="utf-8")
        for heading in ("## Main model", "## Checks", "## Ordinal check", "## Would you play this again?", "## Waiting, hints and wins",
                        "## Speed Duel check"):
            self.assertIn(heading, report)
        # The synthetic data has no difference between the modes, so the check finds them equivalent.
        check = {row["measure"]: row for row in rows(out / "speed_duel_check.csv")}
        self.assertEqual(check["Share of duels won"]["equivalent"], "TRUE", check)

    def test_rq3_replays_the_logged_predictions_and_evaluates(self) -> None:
        out = self.tmp / "rq3"
        run(sys.executable, str(ANALYSIS / "rq3_prediction.py"), str(self.export), "--out", str(out),
            "--num-fits", "1", "--folds", "3", "--bootstrap", "50", "--sensitivity")
        report = (out / "rq3_report.md").read_text(encoding="utf-8")
        self.assertIn("Largest gap between replayed and logged predictions", report)
        self.assertNotIn("FAILED", report)
        summary = rows(out / "summary.csv")[0]
        for column in ("AUC original", "AUC baseline", "AUC standard", "AUC tiered"):
            self.assertTrue(0.3 < float(summary[column]) < 1.0, column)
        self.assertTrue((out / "refined_parameters.csv").exists())
        # The tier replay copies the game's rules: with the frozen values it picks every tier the game asked.
        self.assertIn("(the replay copies the game's rules)", report)
        self.assertTrue((out / "selection_check.csv").exists())
        self.assertIn("Rapid guesses (for the sensitivity analysis)", report)
        self.assertTrue((out / "heldout_predictions_rapid_excluded.csv").exists())

    def test_simulation_and_recovery(self) -> None:
        self.assertIn("## 1. RQ1 comparison", (self.sim / "simulation-summary.md").read_text(encoding="utf-8"))
        run(sys.executable, str(ANALYSIS / "sim_recovery.py"), "--data", str(self.sim / "recovery"),
            "--datasets", "1", "--num-fits", "1", "--out", str(self.sim))
        self.assertIn("prior bias", (self.sim / "recovery-summary.md").read_text(encoding="utf-8"))

    def test_speed_duel_simulation(self) -> None:
        out = self.tmp / "speed"
        run(sys.executable, str(ANALYSIS / "sim_speed_duel.py"), "--studies", "1", "--pupils", "40", "--out", str(out))
        summary = (out / "speed-duel-summary.md").read_text(encoding="utf-8")
        self.assertIn("Vs own usual time + class factor (the game)", summary)
        self.assertIn("Does guessing fast pay?", summary)

    def test_teacher_sheet(self) -> None:
        out = self.tmp / "sheet.html"
        run(NPX, "tsx", "src/simulation/teacherSheet.ts", "--out", str(out), cwd=BACKEND)
        html = out.read_text(encoding="utf-8")
        self.assertEqual(html.count('class="card"'), 36)
        self.assertIn("I enjoyed playing this game very much.", html)


if __name__ == "__main__":
    unittest.main(verbosity=2)
