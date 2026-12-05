# Mathopoly study: analysis scripts

Scripts for the pre-study checks and for answering the three research questions
from the study export (the ZIP from the researcher page, "4. Download data").
Each follows the plan in Chapter 3 of the dissertation.

| Script | Plan | What it does |
|---|---|---|
| `backend/src/simulation/simulate.ts` | #19 | Pre-study simulation (ADEMP): the game's real BKT selection vs fixed medium vs an oracle, on simulated pupils; training size and questions per game; datasets for parameter recovery |
| `backend/src/simulation/ladderStudy.ts` | #19 | Ladder simulation (ADEMP): the three original tiers vs the 1–5 digit ladder vs an oracle, for younger, primary and older pupils; placement rules; grid over carry-over k and the move-up line |
| `analysis/sim_recovery.py` | #19 | Can pyBKT recover known parameters from a study-sized dataset? |
| `analysis/sim_speed_duel.py` | — | Speed Duel fairness: are duels against shadow bots as winnable as against classmates, even if the bots' speed guess is wrong? Does guessing fast ever pay? |
| `analysis/rq1_suitability.py` | #20 | RQ1: share of pupils within 60–85% right, sensitivity analyses, year groups, skills, digit levels, challenge ratings |
| `analysis/rq2_engagement.R` | #21 | RQ2: linear mixed model of engagement by mode (lmerTest), checks, ordinal model, play again, preference, waiting/hints/wins, Speed Duel equivalence check (TOST) |
| `analysis/rq3_prediction.py` | #22 | RQ3: replay check (one estimate per skill and digit level), carry-over k by maximum likelihood, pyBKT refit (standard and per tier), 5-fold CV by pupil, AUC/RMSE, pupil bootstrap, selection check; sensitivity with rapid guesses left out |
| `backend/src/simulation/syntheticStudy.ts` | — | A synthetic study export (test data, not pupils, playing on the ladder) to try every script before the real study |
| `analysis/tests/test_pipeline.py` | — | Runs every script on synthetic data and checks the results |

Results go to `analysis/output/`, which git ignores: real results hold pupil data.

## Setting up (once)

```
python -m pip install -r analysis/requirements.txt
Rscript analysis/install_r_packages.R
npm install
```

Python 3.11+, R 4.3+ and Node 20+.

## Before the study

```
npm run simulate                       # about 6 minutes; analysis/output/simulation/simulation-summary.md
python analysis/sim_recovery.py        # about 20 minutes; analysis/output/simulation/recovery-summary.md
python analysis/sim_speed_duel.py      # about 5 minutes; analysis/output/simulation/speed-duel-summary.md
npm run analysis:check                 # every script on synthetic data, about 1.5 minutes
```

## After the study

Download the ZIP from the researcher page, then:

```
python analysis/rq1_suitability.py  mathopoly-study-data.zip
python analysis/rq3_prediction.py   mathopoly-study-data.zip --sensitivity    # about 40 minutes (pyBKT, 20 starts)
```

R reads the unzipped folder:

```
Rscript analysis/rq2_engagement.R  mathopoly-study-data/
```

Each writes a Markdown report and CSV tables to `analysis/output/rq1`, `rq2` and `rq3`.

## Notes

- **Independent answers** (in time, no hint) are the evidence for RQ1 and RQ3, as in the game. The export marks them in `attempts.csv` (`isIndependent`).
- **RQ3's replay check** must pass before anything else is trusted. The script replays every answer under the game's rules (each game restarts from the training snapshot) and stops if this does not reproduce the predictions the game logged.
- **pyBKT runs single-process.** Its parallel mode hangs on Windows, and with no compiled extension for this Python version each fit with 20 starts takes about two minutes.
- **The face items** are the IMI interest/enjoyment items (version `imi-ie-v1` in the data).
- **Speed Duel** (every Math Duel): each duel answer in `attempts.csv` has `duelResult`, `speedUsualMs`, `speedRatio` and `speedCoins`. RQ2's Speed Duel check tests, per pupil, that the share of duels won and the coins per duel are equivalent in the two modes (bounds 10 points and RM5). If they are not, the shadow bots' speed made one mode easier: report it as a limitation.
