"""Draft-strength and match models: Elo, rolling empirical-Bayes champion value,
logistic regression with a time-based split and temperature calibration.
"""
from __future__ import annotations

import math
from collections import Counter, deque
from dataclasses import dataclass

import numpy as np

from .core import Dataset, Game

SPLIT_DATE = "2026-01-01"
ROLLING_WINDOW = 400      # games of history behind each champion-value estimate
PRIOR_GAMES = 6           # empirical-Bayes shrinkage strength


# ---------------------------------------------------------------- basic stats
def logit(p: float) -> float:
    p = min(max(p, 1e-6), 1 - 1e-6)
    return math.log(p / (1 - p))


def sigmoid(z: float) -> float:
    return 1.0 / (1.0 + math.exp(-z))


def wilson_low(wins: int, n: int, z: float = 1.96) -> float:
    if n == 0:
        return 0.0
    p = wins / n
    denom = 1 + z * z / n
    centre = p + z * z / (2 * n)
    margin = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return max(0.0, (centre - margin) / denom)


# --------------------------------------------------------------------- Elo
def team_elo(games: list[Game], k: float = 24.0, start: float = 1500.0) -> dict:
    """Chronological game-level Elo. Returns final ratings and each game's pre-match ratings."""
    elo: dict[str, float] = {}
    history: dict[str, list[dict]] = {}
    pre: dict[str, tuple[float, float]] = {}
    for g in games:
        for t in g.teams:
            elo.setdefault(t, start)
        a, b = g.blue_id, g.red_id
        pre[g.game_id] = (elo[a], elo[b])
        blue_win = 1.0 if g.winner_id == a else 0.0
        # win probability of the blue-side team
        expected = 1.0 / (1.0 + 10 ** ((elo[b] - elo[a]) / 400.0))
        delta = k * (blue_win - expected)
        elo[a] += delta
        elo[b] -= delta
        for t, d in ((a, delta), (b, -delta)):
            history.setdefault(t, []).append({"game": g.game_id, "rating": round(elo[t], 1), "delta": round(d, 1)})
    return {"final": {t: round(v, 1) for t, v in elo.items()}, "history": history, "pre": pre, "k": k, "start": start}


# --------------------------------------------------- champion draft strength
def _values_from_counts(picks: dict[str, list[int]]) -> tuple[dict[str, float], float]:
    total_w = sum(v[0] for v in picks.values())
    total_n = sum(v[1] for v in picks.values())
    base = (total_w + PRIOR_GAMES) / (total_n + 2 * PRIOR_GAMES) if total_n else 0.5
    base_logit = logit(base)
    out = {}
    for champ, (w, n) in picks.items():
        shrunk = (w + PRIOR_GAMES * base) / (n + PRIOR_GAMES)
        out[champ] = logit(shrunk) - base_logit
    return out, base


def rolling_champion_values(games: list[Game], window: int = ROLLING_WINDOW) -> dict[str, tuple[dict, dict]]:
    """Champion value and team-champion comfort available *before* each game.

    Only the previous `window` games are used, so nothing about the game being
    predicted leaks into its features.
    """
    recent: deque[list[tuple[str, str, int]]] = deque()
    counts: dict[str, list[int]] = {}
    team_counts: dict[tuple[str, str], list[int]] = {}
    out: dict[str, tuple[dict, dict]] = {}
    for g in games:
        vals, _ = _values_from_counts(counts)
        comfort: dict[tuple[str, str], float] = {}
        teams = {a["team_id"] for a in g.picks()}
        for t in teams:
            own = [(c, v) for (tt, c), v in team_counts.items() if tt == t]
            total_w = sum(v[0] for _, v in own)
            total_n = sum(v[1] for _, v in own)
            if total_n == 0:
                continue
            base = (total_w + 4) / (total_n + 8)
            base_logit = logit(base)
            for (tt, c), (w, n) in team_counts.items():
                if tt != t:
                    continue
                comfort[(t, c)] = logit((w + 4 * base) / (n + 4)) - base_logit
        out[g.game_id] = (vals, comfort)
        game_picks = [(a["team_id"], a["champ"], 1 if a["team_id"] == g.winner_id else 0) for a in g.picks()]
        recent.append(game_picks)
        for team, champ, won in game_picks:
            c = counts.setdefault(champ, [0, 0])
            c[0] += won
            c[1] += 1
            tc = team_counts.setdefault((team, champ), [0, 0])
            tc[0] += won
            tc[1] += 1
        while len(recent) > window:
            old = recent.popleft()
            for team, champ, won in old:
                c = counts[champ]
                c[0] -= won
                c[1] -= 1
                if c[1] == 0:
                    del counts[champ]
                tc = team_counts[(team, champ)]
                tc[0] -= won
                tc[1] -= 1
                if tc[1] == 0:
                    del team_counts[(team, champ)]
    return out


def champion_values(games: list[Game]) -> tuple[dict, float]:
    """Final (all-available-data) champion values used by the app for live drafts."""
    picks: dict[str, list[int]] = {}
    for g in games:
        for a in g.picks():
            c = picks.setdefault(a["champ"], [0, 0])
            c[0] += 1 if a["team_id"] == g.winner_id else 0
            c[1] += 1
    return _values_from_counts(picks)


def draft_score(picks_for: list[str], picks_against: list[str], values: dict) -> float:
    return sum(values.get(c, 0.0) for c in picks_for) - sum(values.get(c, 0.0) for c in picks_against)


# ---------------------------------------------------------------- features
@dataclass
class Model:
    weights: list[float]
    mean: list[float]
    std: list[float]
    feature_names: list[str]
    metrics: dict

    def to_json(self) -> dict:
        return {
            "featureNames": self.feature_names,
            "weights": [round(w, 6) for w in self.weights],
            "mean": [round(m, 6) for m in self.mean],
            "std": [round(s, 6) for s in self.std],
            "metrics": self.metrics,
        }


def _design(games: list[Game], elo_pre: dict, rolling: dict) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Features for "does the blue side win?": [elo_gap, pick_quality, comfort]."""
    rows, quality, y = [], [], []
    for g in games:
        vals, comfort = rolling.get(g.game_id, ({}, {}))
        blue = [a for a in g.picks() if g.side_of(a["team_id"]) == "blue"]
        red = [a for a in g.picks() if g.side_of(a["team_id"]) == "red"]
        q = draft_score([a["champ"] for a in blue], [a["champ"] for a in red], vals)
        k = (sum(comfort.get((a["team_id"], a["champ"]), 0.0) for a in blue)
             - sum(comfort.get((a["team_id"], a["champ"]), 0.0) for a in red))
        elo_b, elo_r = elo_pre[g.game_id]
        rows.append([(elo_b - elo_r) / 100.0, q, k])
        quality.append(q)
        y.append(1.0 if g.winner_id == g.blue_id else 0.0)
    return np.array(rows, dtype=float), np.array(quality, dtype=float), np.array(y, dtype=float)


def _fit_logistic(X: np.ndarray, y: np.ndarray, l2: float = 1.0, iters: int = 6000, lr: float = 0.2) -> np.ndarray:
    n, d = X.shape
    Xb = np.hstack([np.ones((n, 1)), X])
    w = np.zeros(d + 1)
    for _ in range(iters):
        p = 1.0 / (1.0 + np.exp(-(Xb @ w)))
        grad = Xb.T @ (p - y) / n
        grad[1:] += l2 * w[1:] / n
        w -= lr * grad
    return w


def _auc(y: np.ndarray, p: np.ndarray) -> float:
    order = np.argsort(p)
    ranks = np.empty_like(order, dtype=float)
    ranks[order] = np.arange(1, len(p) + 1)
    sorted_p = p[order]
    i = 0
    while i < len(sorted_p):
        j = i
        while j + 1 < len(sorted_p) and sorted_p[j + 1] == sorted_p[i]:
            j += 1
        if j > i:
            ranks[order[i:j + 1]] = (ranks[order[i]] + ranks[order[j]]) / 2
        i = j + 1
    pos = y == 1
    n_pos, n_neg = pos.sum(), (~pos).sum()
    if n_pos == 0 or n_neg == 0:
        return float("nan")
    return float((ranks[pos].sum() - n_pos * (n_pos + 1) / 2) / (n_pos * n_neg))


def _brier(y: np.ndarray, p: np.ndarray) -> float:
    return float(np.mean((p - y) ** 2))


def _logloss(y: np.ndarray, p: np.ndarray) -> float:
    p = np.clip(p, 1e-9, 1 - 1e-9)
    return float(-np.mean(y * np.log(p) + (1 - y) * np.log(1 - p)))


def calibration_table(y: np.ndarray, p: np.ndarray, bins: int = 5) -> list[dict]:
    out = []
    edges = np.linspace(0, 1, bins + 1)
    for lo, hi in zip(edges[:-1], edges[1:]):
        mask = (p >= lo) & (p < hi if hi < 1 else p <= hi)
        n = int(mask.sum())
        out.append({
            "range": [round(float(lo), 2), round(float(hi), 2)],
            "n": n,
            "predicted": round(float(p[mask].mean()), 3) if n else None,
            "observed": round(float(y[mask].mean()), 3) if n else None,
        })
    return out


def _logsigmoid(z):
    return -np.log1p(np.exp(-np.abs(z))) - np.maximum(-z, 0)


def _fit_temperature(z: np.ndarray, y: np.ndarray) -> float:
    """Scalar temperature T on the logit that minimises log loss (Platt-style scaling)."""
    best_t, best_ll = 1.0, float("inf")
    for t in np.arange(0.5, 2.01, 0.05):
        p = 1 / (1 + np.exp(-z / t))
        ll = _logloss(y, p)
        if ll < best_ll:
            best_t, best_ll = float(t), ll
    return round(best_t, 2)


def train_models(dataset: Dataset) -> dict:
    games = [g for g in dataset.games if g.started is not None]
    train = [g for g in games if g.started.isoformat() < SPLIT_DATE]
    test = [g for g in games if g.started.isoformat() >= SPLIT_DATE]

    elo = team_elo(games)
    rolling = rolling_champion_values(games)
    values_all, base_all = champion_values(games)

    Xtr, q_tr, ytr = _design(train, elo["pre"], rolling)
    Xte, q_te, yte = _design(test, elo["pre"], rolling)

    # ---- draft-only model (equal team strength): pick quality + comfort
    Xd_tr, Xd_te = Xtr[:, 1:3], Xte[:, 1:3]
    w_draft = _fit_logistic(Xd_tr, ytr, l2=1.0)
    p_draft_te = 1 / (1 + np.exp(-(w_draft[0] + Xd_te @ w_draft[1:])))
    p_draft_tr = 1 / (1 + np.exp(-(w_draft[0] + Xd_tr @ w_draft[1:])))

    # ---- full match model, temperature-fitted on the tail of the training period
    cut = int(len(Xtr) * 0.8)
    mean, std = Xtr[:cut].mean(axis=0), Xtr[:cut].std(axis=0)
    std[std == 0] = 1.0
    w_tmp = _fit_logistic((Xtr[:cut] - mean) / std, ytr[:cut], l2=1.0)
    z_val = w_tmp[0] + ((Xtr[cut:] - mean) / std) @ w_tmp[1:]
    temperature = _fit_temperature(z_val, ytr[cut:])

    w_full = _fit_logistic((Xtr - mean) / std, ytr, l2=1.0)
    z_te = w_full[0] + ((Xte - mean) / std) @ w_full[1:]
    p_full_te = 1 / (1 + np.exp(-z_te / temperature))
    z_tr = w_full[0] + ((Xtr - mean) / std) @ w_full[1:]
    p_full_tr = 1 / (1 + np.exp(-z_tr / temperature))

    w_elo = _fit_logistic(Xtr[:, 0:1], ytr, l2=1.0)
    p_elo_te = 1 / (1 + np.exp(-(w_elo[0] + w_elo[1] * Xte[:, 0])))

    metrics = {
        "split": {"trainGames": len(train), "testGames": len(test), "cutoff": SPLIT_DATE},
        "draftOnly": {
            "trainAuc": round(_auc(ytr, p_draft_tr), 3),
            "testAuc": round(_auc(yte, p_draft_te), 3),
            "testBrier": round(_brier(yte, p_draft_te), 4),
            "testLogloss": round(_logloss(yte, p_draft_te), 4),
            "calibration": calibration_table(yte, p_draft_te),
        },
        "match": {
            "trainAuc": round(_auc(ytr, p_full_tr), 3),
            "testAuc": round(_auc(yte, p_full_te), 3),
            "testBrier": round(_brier(yte, p_full_te), 4),
            "testLogloss": round(_logloss(yte, p_full_te), 4),
            "temperature": temperature,
            "calibration": calibration_table(yte, p_full_te),
        },
        "baselines": {
            "eloOnlyTestAuc": round(_auc(yte, p_elo_te), 3),
            "blueSideTestWinRate": round(float(yte.mean()), 3),
        },
        "championValueWindowGames": ROLLING_WINDOW,
        "priorGames": PRIOR_GAMES,
    }

    return {
        "draft_model": {
            "weights": [round(float(w), 6) for w in w_draft],
            "featureNames": ["intercept", "pickQuality", "comfort"],
            "metrics": metrics["draftOnly"],
        },
        "match_model": Model(
            weights=[float(w) for w in w_full], mean=[float(m) for m in mean], std=[float(s) for s in std],
            feature_names=["eloDiffPer100", "pickQuality", "comfort"],
            metrics=metrics["match"],
        ).to_json() | {"temperature": temperature},
        "metrics": metrics,
        "champion_values": {c: round(v, 4) for c, v in values_all.items()},
        "baseline_pick_winrate": round(base_all, 4),
        "elo": elo["final"],
        "elo_pre": elo["pre"],
        "elo_params": {"k": elo["k"], "start": elo["start"]},
    }


def predict_match(blue_elo: float, red_elo: float, quality: float, comfort: float, model: dict) -> float:
    w = model["matchModel"]["weights"]
    mean = model["matchModel"]["mean"]
    std = model["matchModel"]["std"]
    t = model["matchModel"].get("temperature", 1.0)
    feats = [(blue_elo - red_elo) / 100.0, quality, comfort]
    z = w[0] + sum(w[i + 1] * ((feats[i] - mean[i]) / std[i]) for i in range(len(feats)))
    return float(1 / (1 + math.exp(-z / t)))


def predict_draft(quality: float, comfort: float, model: dict) -> float:
    a, b, c = model["draftModel"]["weights"]
    return float(1 / (1 + math.exp(-(a + b * quality + c * comfort))))
