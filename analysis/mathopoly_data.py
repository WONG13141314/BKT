"""Loading the study export (the ZIP from the researcher page, or its unzipped folder).

Every analysis script reads the data through here, so all of them agree on how
the files are read: booleans as True/False, times as UTC, and which answers are
evidence ("independent": answered in time, without a hint).
"""
from __future__ import annotations

import io
import math
import zipfile
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

SKILLS = ["Addition", "Subtraction", "Multiplication", "Division"]
TARGET_LOW, TARGET_HIGH = 0.60, 0.85
MIN_ANSWERS, MIN_SKILL_ANSWERS = 10, 5

# The game's frozen BKT values (backend/src/bkt/bkt.defaults.ts, kt-idem-v1).
INITIAL_MASTERY = 0.10
LEARN = 0.10
GUESS_SLIP = {1: (0.30, 0.05), 2: (0.25, 0.10), 3: (0.20, 0.10)}
CLAMP = (0.001, 0.999)

# The ladder (backend/src/bkt/ladder.ts, ladder-v1): five digit levels per skill,
# each with its own estimate. A level reached by moving up starts from a share k
# of the progress on the level below; one reached by moving down, from the prior.
CARRY_OVER = 0.5
# Medium and hard questions unlock on the skill's answers at every level (ladder.ts gateAttempts).


def tiers_at(level: int) -> int:
    """Levels 1 and 2 have two tiers; levels 3 to 5 (and the original three tiers, level 0) have three."""
    return 2 if 1 <= level <= 2 else 3


def carry_over(p_below: float, k: float = CARRY_OVER, prior: float = INITIAL_MASTERY) -> float:
    """Where a level reached by moving up starts (ladder.ts carryOver)."""
    return min(CLAMP[1], max(CLAMP[0], prior + k * max(0.0, p_below - prior)))

FILES = ["participants", "groups", "group_changes", "games", "game_players", "attempts", "snapshots", "feedback"]


@dataclass
class Export:
    participants: pd.DataFrame
    groups: pd.DataFrame
    group_changes: pd.DataFrame
    games: pd.DataFrame
    game_players: pd.DataFrame
    attempts: pd.DataFrame
    snapshots: pd.DataFrame
    feedback: pd.DataFrame


def _boolean(series: pd.Series) -> pd.Series:
    return series.map(lambda v: v is True or str(v).strip().lower() in ("true", "t", "1"))


def load_export(path: str | Path) -> Export:
    """Read every CSV of the export from a ZIP file or a folder."""
    path = Path(path)
    tables: dict[str, pd.DataFrame] = {}
    if path.suffix.lower() == ".zip":
        with zipfile.ZipFile(path) as archive:
            for name in FILES:
                tables[name] = pd.read_csv(io.BytesIO(archive.read(f"{name}.csv")))
    else:
        for name in FILES:
            tables[name] = pd.read_csv(path / f"{name}.csv")

    a = tables["attempts"]
    for column in ("isCorrect", "timedOut", "isIndependent"):
        a[column] = _boolean(a[column])
    a["answeredAt"] = pd.to_datetime(a["answeredAt"], utc=True)
    a["difficulty"] = a["difficulty"].astype(int)
    a["hintLevel"] = a["hintLevel"].fillna(0).astype(int)
    # Digit level (1-5) asked and after the answer; 0 = the original three tiers (no ladder).
    for column in ("level", "levelAfter"):
        if column not in a.columns:
            a[column] = np.nan
    a["level"] = pd.to_numeric(a["level"], errors="coerce").fillna(0).astype(int)
    a["levelAfter"] = pd.to_numeric(a["levelAfter"], errors="coerce").fillna(a["level"]).astype(int)
    a["phase"] = np.where(a["context"] == "WARMUP", "training", "game")
    # Time order within each pupil; the opportunity index breaks exact ties.
    tables["attempts"] = a.sort_values(["participantCode", "answeredAt", "opportunityIndex"], kind="stable").reset_index(drop=True)

    gp = tables["game_players"]
    for column in ("isBot", "awayAtEnd"):
        gp[column] = _boolean(gp[column])
    tables["participants"]["trainingComplete"] = _boolean(tables["participants"]["trainingComplete"])
    g = tables["games"]
    for column in ("startedAt", "endedAt"):
        g[column] = pd.to_datetime(g[column], utc=True)
    return Export(**tables)


def finished_game_ids(export: Export) -> set[str]:
    """Games that ended normally (all rounds played, or the clock): not interrupted or disconnected."""
    g = export.games
    return set(g.loc[g["endReason"].isin(["FINISHED", "TIME_UP"]), "gameId"].astype(str))


def wilson(successes: int, total: int, z: float = 1.959964) -> tuple[float, float, float]:
    """A proportion with its Wilson 95% interval."""
    if total == 0:
        return (math.nan, math.nan, math.nan)
    p = successes / total
    centre = (p + z * z / (2 * total)) / (1 + z * z / total)
    half = z * math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / (1 + z * z / total)
    return (p, max(0.0, centre - half), min(1.0, centre + half))


def classify(rate: float) -> str:
    if rate < TARGET_LOW:
        return "below"
    if rate > TARGET_HIGH:
        return "above"
    return "within"


def bkt_update(mastery: float, correct: bool, guess: float, slip: float, learn: float) -> float:
    """The game's BKT update: Bayes on the answer, then learning, clamped as the game clamps."""
    # A degenerate refit (guess or slip of 0) can make an answer impossible under
    # the model; the estimate then stays as it was instead of dividing by zero.
    if correct:
        evidence = mastery * (1 - slip) + (1 - mastery) * guess
        posterior = mastery * (1 - slip) / evidence if evidence > 0 else mastery
    else:
        evidence = mastery * slip + (1 - mastery) * (1 - guess)
        posterior = mastery * slip / evidence if evidence > 0 else mastery
    return min(CLAMP[1], max(CLAMP[0], posterior + (1 - posterior) * learn))


def markdown_table(frame: pd.DataFrame) -> str:
    """A pandas table as Markdown, without the optional 'tabulate' package."""
    columns = [str(c) for c in frame.columns]
    lines = ["| " + " | ".join(columns) + " |", "|" + "|".join("---" for _ in columns) + "|"]
    for _, row in frame.iterrows():
        lines.append("| " + " | ".join("" if pd.isna(v) else str(v) for v in row.tolist()) + " |")
    return "\n".join(lines)
