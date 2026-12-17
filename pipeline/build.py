#!/usr/bin/env python3
"""Build the app's data files from the GRID starter data.

    STL_DATA_DIR=/path/to/grid-data python -m pipeline.build

Writes aggregate-only JSON to app/data (no raw GRID rows, per the data licence),
plus parity fixtures used by the browser tests.
"""
from __future__ import annotations

import json
import math
import os
import sys
from pathlib import Path

from .aggregate import team_profile
from .core import draft_order_check, load_dataset
from .model import predict_draft, predict_match, train_models

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("STL_DATA_DIR", "/workspace/work/grid-data"))
OUT = ROOT / "app" / "data"


def fearless_check(dataset) -> dict:
    multi = 0
    repeats = 0
    for games in dataset.by_series().values():
        if len(games) < 2:
            continue
        multi += 1
        for i in range(len(games) - 1):
            if {x["champ"] for x in games[i].picks()} & {x["champ"] for x in games[i + 1].picks()}:
                repeats += 1
                break
    return {"multiGameSeries": multi, "seriesWithRepeatedPick": repeats,
            "verified": multi > 0 and repeats == 0}


def main() -> int:
    ds = load_dataset(DATA_DIR)
    print(f"games={len(ds.games)} series={len(ds.by_series())} teams={len(ds.team_names)} champions={len(ds.champion_names)}")

    order = draft_order_check(ds.games)
    fearless = fearless_check(ds)
    print("draft order:", order)
    print("fearless:", fearless)

    models = train_models(ds)
    print("draft auc:", models["metrics"]["draftOnly"]["testAuc"], "match auc:", models["metrics"]["match"]["testAuc"],
          "elo auc:", models["metrics"]["baselines"]["eloOnlyTestAuc"])

    values_all = models["champion_values"]
    elo = models["elo"]

    picks: dict[str, list[int]] = {}
    bans: dict[str, int] = {}
    for g in ds.games:
        for a in g.picks():
            c = picks.setdefault(a["champ"], [0, 0])
            c[0] += 1
            c[1] += 1 if a["team_id"] == g.winner_id else 0
        for a in g.bans():
            bans[a["champ"]] = bans.get(a["champ"], 0) + 1
    total_games = len(ds.games)
    champions = {}
    for champ in ds.champion_names:
        p = picks.get(champ, [0, 0])
        championships = p[0]
        champions[champ] = {
            "picks": p[0],
            "wins": p[1],
            "winRate": round(p[1] / p[0], 3) if p[0] else None,
            "bans": bans.get(champ, 0),
            "presence": round((p[0] + bans.get(champ, 0)) / total_games, 4) if total_games else 0,
            "value": values_all.get(champ, 0.0),
        }

    profiles = {}
    for team_id in sorted(ds.team_names, key=lambda t: ds.team_names[t]):
        profiles[team_id] = team_profile(ds, team_id, values_all, elo)

    dates = [g.started for g in ds.games if g.started]
    events: dict[str, int] = {}
    for g in ds.games:
        key = g.event.split(" - ")[0]
        events[key] = events.get(key, 0) + 1

    meta = {
        "title": "Skyline - Fearless Draft Intelligence",
        "generatedFrom": "GRID official esports data (Cloud9 x JetBrains Sky's The Limit 2026 starter kit)",
        "dataWindow": {"first": min(dates).date().isoformat(), "last": max(dates).date().isoformat()},
        "games": total_games,
        "series": len(ds.by_series()),
        "teams": len(ds.team_names),
        "champions": len(ds.champion_names),
        "patches": sorted({g.patch for g in ds.games if g.patch}),
        "events": dict(sorted(events.items(), key=lambda kv: -kv[1])),
        "draftOrderCheck": order,
        "fearlessCheck": fearless,
        "baselinePickWinRate": models["baseline_pick_winrate"],
        "eloParams": models["elo_params"],
        "notes": [
            "Aggregates only: counts, rates and fitted coefficients. No GRID event rows are redistributed.",
            "Champion value = empirical-Bayes shrunk win-rate advantage (logit scale) over 2025-26 pro games.",
        ],
    }

    teams = [{
        "id": p["id"], "name": p["name"], "games": p["games"], "wins": p["wins"],
        "series": p["series"], "winRate": p["winRate"], "elo": p["elo"],
        "lastGame": p["lastGame"], "events": p["events"],
    } for p in profiles.values()]
    teams.sort(key=lambda t: (-(t["elo"] or 0), t["name"]))

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "profiles").mkdir(exist_ok=True)
    write(OUT / "meta.json", meta)
    write(OUT / "teams.json", teams)
    write(OUT / "champions.json", champions)
    write(OUT / "model.json", {
        "draftModel": models["draft_model"],
        "matchModel": models["match_model"],
        "metrics": models["metrics"],
    })
    for tid, prof in profiles.items():
        write(OUT / "profiles" / f"{tid}.json", prof)

    model_doc = {"draftModel": models["draft_model"], "matchModel": models["match_model"]}
    parity = []
    for g in ds.games[-40:]:
        blue = [a["champ"] for a in g.picks() if g.side_of(a["team_id"]) == "blue"]
        red = [a["champ"] for a in g.picks() if g.side_of(a["team_id"]) == "red"]
        score = sum(values_all.get(c, 0.0) for c in blue) - sum(values_all.get(c, 0.0) for c in red)
        comfort = 0.0
        for team_id, sign in ((g.blue_id, 1), (g.red_id, -1)):
            prof = profiles[team_id]
            totals = prof["totals"]
            base_p = (totals["pickWins"] + 4) / (totals["picks"] + 8)
            base_logit = math.log(base_p / (1 - base_p))
            for a in g.picks_for(team_id):
                row = next((r for r in prof["picks"] if r["champ"] == a["champ"]), None)
                if not row:
                    continue
                shrunk = (row["wins"] + 4 * base_p) / (row["n"] + 4)
                comfort += sign * (math.log(shrunk / (1 - shrunk)) - base_logit)
        elo_b, elo_r = models["elo_pre"][g.game_id]
        parity.append({
            "gameId": g.game_id,
            "blue": blue, "red": red,
            "eloBlue": round(elo_b, 1), "eloRed": round(elo_r, 1),
            "draftScore": round(score, 6),
            "comfort": round(comfort, 6),
            "pMatch": round(predict_match(elo_b, elo_r, score, comfort, model_doc), 6),
            "pDraft": round(predict_draft(score, comfort, model_doc), 6),
        })
    # comfort parity: the same shrinkage the browser uses (prior 4) on real profiles
    comfort = []
    for team_id, prof in list(profiles.items()):
        totals = prof["totals"]
        base_p = (totals["pickWins"] + 4) / (totals["picks"] + 8)
        base_logit = __import__("math").log(base_p / (1 - base_p))
        for row in prof["picks"][:3]:
            shrunk = (row["wins"] + 4 * base_p) / (row["n"] + 4)
            val = __import__("math").log(shrunk / (1 - shrunk)) - base_logit
            comfort.append({"teamId": team_id, "champ": row["champ"], "n": row["n"],
                            "wins": row["wins"], "comfort": round(val, 6)})
    fixtures = ROOT / "tests" / "fixtures"
    fixtures.mkdir(parents=True, exist_ok=True)
    write(fixtures / "parity.json", parity)
    write(fixtures / "comfort.json", comfort)
    app_fixtures = OUT / "fixtures"
    app_fixtures.mkdir(exist_ok=True)
    write(app_fixtures / "parity.json", parity)
    write(app_fixtures / "comfort.json", comfort)

    total = sum(p.stat().st_size for p in OUT.rglob("*.json"))
    print("wrote", len(list(OUT.rglob("*.json"))), "json files,", total // 1024, "KB total")
    return 0


def write(path: Path, obj) -> None:
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
