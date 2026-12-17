#!/usr/bin/env python3
"""Parse GRID League of Legends series feeds into compact draft tables.

    python3 -m pipeline.parse --data-dir ../grid --out ../grid/parsed

Writes draft_actions.csv and games_parsed.csv into --out, which must live outside
this repository: the GRID data licence forbids redistributing the feeds or extracts
of them.
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

import zstandard as zstd


def parse_file(path: Path):
    """Yield (game_id, sequence, kind, team_id, side, champion) for one series feed."""
    current_game = None
    with zstd.open(path, "rt", encoding="utf-8") as feed:
        for line in feed:
            envelope = json.loads(line)
            for event in envelope.get("events", []):
                kind = event.get("type")
                if kind == "series-started-game":
                    games = event.get("seriesStateDelta", {}).get("games") or []
                    if games:
                        current_game = games[0].get("id")
                    continue
                if kind not in ("team-picked-character", "team-banned-character"):
                    continue
                action = "pick" if kind == "team-picked-character" else "ban"
                actor = event.get("actor") or {}
                team_id = actor.get("id")
                side = (actor.get("state") or {}).get("side")
                champion = ((event.get("target") or {}).get("state") or {}).get("name")
                if not champion:
                    champion = ((event.get("target") or {}).get("stateDelta") or {}).get("name")
                game_id, sequence = current_game, None
                for game in event.get("seriesStateDelta", {}).get("games") or []:
                    game_id = game.get("id") or game_id
                    for draft_action in game.get("draftActions") or []:
                        if (draft_action.get("draftable") or {}).get("name") == champion \
                                and draft_action.get("type") == action:
                            sequence = draft_action.get("sequenceNumber")
                yield game_id, sequence, action, team_id, side, champion


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--data-dir", required=True, help="GRID starter kit checkout")
    ap.add_argument("--out", required=True, help="where the parsed CSVs go (outside this repo)")
    args = ap.parse_args()

    data_dir = Path(args.data_dir)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    series = list(csv.DictReader(open(data_dir / "lol" / "series.csv", newline="", encoding="utf-8")))

    rows = []
    for index, item in enumerate(series):
        feed = data_dir / item["file"]
        if not feed.exists():
            print("missing", feed, file=sys.stderr)
            continue
        for game_id, sequence, kind, team_id, side, champion in parse_file(feed):
            rows.append({
                "series_id": item["series_id"], "event": item["event"], "stage": item["stage"],
                "scheduled_start": item["scheduled_start"], "teams": item["teams"],
                "game_id": game_id, "seq": sequence, "kind": kind,
                "team_id": team_id, "side": side, "champion": champion,
            })
        if (index + 1) % 100 == 0:
            print(index + 1, "series", len(rows), "rows", flush=True)

    with open(out_dir / "draft_actions.csv", "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)
    print("draft actions:", len(rows))

    index = {item["series_id"]: item for item in series}
    with_draft = {row["game_id"] for row in rows}
    games = []
    with open(data_dir / "meta" / "games.csv", newline="", encoding="utf-8") as f:
        for game in csv.DictReader(f):
            if game["title"] != "lol":
                continue
            item = index.get(game["series_id"], {})
            games.append({**game, "event_full": item.get("event", ""), "stage": item.get("stage", ""),
                          "has_draft": game["game_id"] in with_draft})
    with open(out_dir / "games_parsed.csv", "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(games[0].keys()))
        writer.writeheader()
        writer.writerows(games)
    print("games:", len(games), "with draft:", sum(1 for g in games if g["has_draft"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
