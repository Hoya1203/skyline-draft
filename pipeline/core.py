"""Core dataset structures for the Skyline draft-intelligence pipeline.

The GRID starter data (licensed for this hackathon only) is read from a directory
outside the project repository; nothing here writes raw feeds anywhere.
"""
from __future__ import annotations

import csv
import datetime as dt
from dataclasses import dataclass, field
from pathlib import Path

# The 2025-26 pro draft order, verified against 1,718 complete GRID drafts:
# (sequence number, action, side) - sequence 1 is the first ban.
DRAFT_ORDER = [
    (1, "ban", "blue"), (2, "ban", "red"), (3, "ban", "blue"),
    (4, "ban", "red"), (5, "ban", "blue"), (6, "ban", "red"),
    (7, "pick", "blue"),
    (8, "pick", "red"), (9, "pick", "red"),
    (10, "pick", "blue"), (11, "pick", "blue"),
    (12, "pick", "red"),
    (13, "ban", "red"), (14, "ban", "blue"),
    (15, "ban", "red"), (16, "ban", "blue"),
    (17, "pick", "red"),
    (18, "pick", "blue"), (19, "pick", "blue"),
    (20, "pick", "red"),
]

FIRST_PICK_SEQ = {7: "blue", 12: "red"}  # first pick of each side


def _parse_ts(value: str) -> dt.datetime | None:
    if not value:
        return None
    try:
        return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


@dataclass
class Game:
    game_id: str
    series_id: str
    number: int
    patch: str
    started: dt.datetime | None
    blue_id: str
    red_id: str
    blue_name: str
    red_name: str
    winner_id: str
    event: str
    stage: str
    actions: list[dict] = field(default_factory=list)

    @property
    def teams(self) -> tuple[str, str]:
        return (self.blue_id, self.red_id)

    def picks(self) -> list[dict]:
        return [a for a in self.actions if a["kind"] == "pick"]

    def bans(self) -> list[dict]:
        return [a for a in self.actions if a["kind"] == "ban"]

    def picks_for(self, team_id: str) -> list[dict]:
        return [a for a in self.actions if a["kind"] == "pick" and a["team_id"] == team_id]

    def side_of(self, team_id: str) -> str:
        return "blue" if team_id == self.blue_id else "red"

    def opponent_of(self, team_id: str) -> str:
        return self.red_id if team_id == self.blue_id else self.blue_id


@dataclass
class Dataset:
    games: list[Game]
    team_names: dict[str, str]
    champion_names: list[str]
    source_dir: Path

    def by_series(self) -> dict[str, list[Game]]:
        out: dict[str, list[Game]] = {}
        for g in self.games:
            out.setdefault(g.series_id, []).append(g)
        for games in out.values():
            games.sort(key=lambda g: g.number)
        return out

    def team_games(self, team_id: str) -> list[Game]:
        return [g for g in self.games if team_id in g.teams]


def load_dataset(data_dir: str | Path, require_complete: bool = True) -> Dataset:
    """Load the parsed CSVs produced by `parse_drafts.py`.

    `require_complete` keeps only games that have all 20 draft actions, a
    recorded winner and both team ids - the analysis base used in the app.
    """
    data_dir = Path(data_dir)
    actions_by_game: dict[str, list[dict]] = {}
    with open(data_dir / "draft_actions.csv", newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            gid = row["game_id"]
            if not gid:
                continue
            actions_by_game.setdefault(gid, []).append({
                "seq": int(row["seq"]),
                "kind": row["kind"],
                "team_id": row["team_id"],
                "side": row["side"],
                "champ": row["champion"],
            })

    games: list[Game] = []
    team_names: dict[str, str] = {}
    champs: set[str] = set()
    with open(data_dir / "games_parsed.csv", newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            gid = row["game_id"]
            acts = sorted(actions_by_game.get(gid, []), key=lambda a: a["seq"])
            if require_complete and (len(acts) != 20 or not row["winner_team_id"]):
                continue
            if row["team1_side"] == "blue":
                blue_id, blue_name, red_id, red_name = row["team1_id"], row["team1_name"], row["team2_id"], row["team2_name"]
            else:
                blue_id, blue_name, red_id, red_name = row["team2_id"], row["team2_name"], row["team1_id"], row["team1_name"]
            team_names[blue_id] = blue_name
            team_names[red_id] = red_name
            for a in acts:
                champs.add(a["champ"])
            games.append(Game(
                game_id=gid, series_id=row["series_id"], number=int(row["game_number"] or 1),
                patch=row["patch"], started=_parse_ts(row["started_at"]),
                blue_id=blue_id, red_id=red_id, blue_name=blue_name, red_name=red_name,
                winner_id=row["winner_team_id"], event=row.get("event_full", ""),
                stage=row.get("stage", ""), actions=acts,
            ))

    games.sort(key=lambda g: (g.started or dt.datetime.min.replace(tzinfo=dt.timezone.utc), g.game_id))
    return Dataset(games=games, team_names=team_names, champion_names=sorted(champs), source_dir=data_dir)


def draft_order_check(games: list[Game]) -> dict:
    """Confirm every complete draft follows the standard 20-step order.

    GRID labels the map side for each team; in 240 of the drafts in this dataset the
    team labelled red takes the first ban and first pick, so the check anchors on the
    first acting side of each game instead of assuming blue picks first.
    """
    mismatches = 0
    checked = 0
    red_first = 0
    for g in games:
        if len(g.actions) != 20:
            continue
        checked += 1
        first = next((a for a in g.actions if a["seq"] == 1), None)
        if first is None:
            mismatches += 1
            continue
        first_side = g.side_of(first["team_id"])
        if first_side == "red":
            red_first += 1
        other = "red" if first_side == "blue" else "blue"
        ok = True
        for seq, kind, side in DRAFT_ORDER:
            action = next((a for a in g.actions if a["seq"] == seq), None)
            want = first_side if side == "blue" else other
            if action is None or action["kind"] != kind or g.side_of(action["team_id"]) != want:
                ok = False
                break
        mismatches += 0 if ok else 1
    return {"checked": checked, "mismatches": mismatches, "draftsStartingOnRed": red_first}
