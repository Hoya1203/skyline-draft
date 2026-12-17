"""Pipeline tests: parsing, Elo, champion value, aggregation and model sanity."""
from __future__ import annotations

import csv
import json
import os
import tempfile
import unittest
from pathlib import Path

import numpy as np

from pipeline import model as M
from pipeline.aggregate import team_profile
from pipeline.core import DRAFT_ORDER, draft_order_check, load_dataset


def write_fixture(dirpath: Path) -> None:
    games = [
        # game 1: blue 1 wins; game 2: red 2 wins; game 3 incomplete (no winner file row)
        dict(title="lol", series_id="1", game_id="g1", game_number="1", map="SR", patch="15.1",
             started_at="2025-02-01T10:00:00Z", finished="True", winner_team_id="A",
             team1_id="A", team1_name="Alpha", team1_side="blue", team1_score="1",
             team2_id="B", team2_name="Beta", team2_side="red", team2_score="0",
             session="1", session_valid="True", event_full="LCS - Split 1", stage="Groups", has_draft="True"),
        dict(title="lol", series_id="1", game_id="g2", game_number="2", map="SR", patch="15.1",
             started_at="2025-02-01T11:00:00Z", finished="True", winner_team_id="B",
             team1_id="A", team1_name="Alpha", team1_side="blue", team1_score="0",
             team2_id="B", team2_name="Beta", team2_side="red", team2_score="1",
             session="1", session_valid="True", event_full="LCS - Split 1", stage="Groups", has_draft="True"),
        dict(title="lol", series_id="2", game_id="g3", game_number="1", map="SR", patch="15.2",
             started_at="2025-02-02T10:00:00Z", finished="False", winner_team_id="",
             team1_id="A", team1_name="Alpha", team1_side="red", team1_score="0",
             team2_id="B", team2_name="Beta", team2_side="blue", team2_score="0",
             session="1", session_valid="True", event_full="LCS - Split 1", stage="Groups", has_draft="False"),
    ]
    with open(dirpath / "games_parsed.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(games[0].keys()))
        w.writeheader()
        w.writerows(games)

    rows = []

    def draft(game_id, blue_id, red_id):
        picks_blue = ["Ahri", "Vi", "Rell", "Jinx", "Gnar"]
        picks_red = ["Azir", "Sejuani", "Rakan", "Varus", "Renekton"]
        for seq, kind, side in DRAFT_ORDER:
            if kind == "ban":
                champ = f"Ban{seq}"
                team = blue_id if side == "blue" else red_id
            else:
                order = [s for s, k, _ in DRAFT_ORDER if k == "pick"]
                idx = {side: 0, ("blue" if side == "red" else "red"): 0}
                if side == "blue":
                    champ = picks_blue.pop(0)
                else:
                    champ = picks_red.pop(0)
                team = blue_id if side == "blue" else red_id
            rows.append(dict(series_id="1", event="LCS - Split 1", stage="Groups",
                             scheduled_start="2025-02-01T10:00:00Z", teams="Alpha vs Beta",
                             game_id=game_id, seq=seq, kind=kind, team_id=team, side=side, champion=champ))

    draft("g1", "A", "B")
    draft("g2", "A", "B")
    with open(dirpath / "draft_actions.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)


class CoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        write_fixture(self.dir)
        self.ds = load_dataset(self.dir)

    def tearDown(self):
        self.tmp.cleanup()

    def test_draft_order_shape(self):
        self.assertEqual(len(DRAFT_ORDER), 20)
        self.assertEqual(sum(1 for _, k, _ in DRAFT_ORDER if k == "ban"), 10)
        self.assertEqual(sum(1 for _, k, _ in DRAFT_ORDER if k == "pick"), 10)
        self.assertEqual(DRAFT_ORDER[0], (1, "ban", "blue"))
        self.assertEqual(DRAFT_ORDER[-1], (20, "pick", "red"))

    def test_incomplete_games_are_dropped(self):
        self.assertEqual(len(self.ds.games), 2)
        self.assertEqual({g.game_id for g in self.ds.games}, {"g1", "g2"})

    def test_side_normalisation(self):
        g = self.ds.games[0]
        self.assertEqual(g.blue_name, "Alpha")
        self.assertEqual(g.side_of("B"), "red")
        self.assertEqual(g.opponent_of("A"), "B")

    def test_picks_per_side(self):
        g = self.ds.games[0]
        self.assertEqual(len(g.picks_for("A")), 5)
        self.assertEqual(len(g.picks_for("B")), 5)
        self.assertEqual(len(g.bans()), 10)

    def test_draft_order_check_passes_fixture(self):
        self.assertEqual(draft_order_check(self.ds.games)["mismatches"], 0)

    def test_profile_counts(self):
        values, _ = M.champion_values(self.ds.games)
        prof = team_profile(self.ds, "A", values)
        self.assertEqual(prof["games"], 2)
        self.assertEqual(prof["wins"], 1)
        self.assertEqual(prof["winRate"], 0.5)
        self.assertEqual(prof["totals"]["picks"], 10)
        self.assertEqual(prof["totals"]["bans"], 10)
        self.assertEqual(prof["fearless"]["seriesWithMultipleGames"], 1)
        self.assertTrue(prof["insights"])
        # every insight carries a sample line
        for ins in prof["insights"]:
            self.assertTrue(ins["evidence"])


class ModelTests(unittest.TestCase):
    def test_sigmoid_logit_roundtrip(self):
        for p in (0.01, 0.3, 0.5, 0.87, 0.999):
            self.assertAlmostEqual(M.sigmoid(M.logit(p)), p, places=6)

    def test_wilson_bounds(self):
        self.assertEqual(M.wilson_low(0, 0), 0.0)
        self.assertLess(M.wilson_low(1, 3), 1 / 3)
        self.assertGreater(M.wilson_low(30, 40), 0.55)
        self.assertLess(M.wilson_low(30, 40), 0.75)

    def test_auc_endpoints(self):
        y = np.array([1, 1, 0, 0], dtype=float)
        self.assertAlmostEqual(M._auc(y, np.array([0.9, 0.8, 0.2, 0.1])), 1.0)
        self.assertAlmostEqual(M._auc(y, np.array([0.1, 0.2, 0.8, 0.9])), 0.0)
        self.assertAlmostEqual(M._auc(y, np.array([0.5, 0.5, 0.5, 0.5])), 0.5)

    def test_elo_moves_toward_winner(self):
        tmp = tempfile.TemporaryDirectory()
        try:
            d = Path(tmp.name)
            write_fixture(d)
            ds = load_dataset(d)
            elo = M.team_elo(ds.games)
            # game 1: Alpha (blue) won from equal ratings, so its rating must have risen then
            hist = elo["history"]["A"]
            self.assertGreater(hist[0]["rating"], 1500)
            self.assertLess(hist[1]["rating"], hist[0]["rating"])  # then lost game 2
            self.assertAlmostEqual(sum(elo["final"].values()), 3000, places=1)
        finally:
            tmp.cleanup()

    def test_champion_values_shrink(self):
        tmp = tempfile.TemporaryDirectory()
        try:
            d = Path(tmp.name)
            write_fixture(d)
            ds = load_dataset(d)
            values, base = M.champion_values(ds.games)
            self.assertTrue(values)
            self.assertTrue(0 < base < 1)
            self.assertLess(abs(max(values.values())), 3)  # shrinkage keeps values sane
        finally:
            tmp.cleanup()

    def test_temperature_is_positive(self):
        z = np.array([-1.0, 0.0, 1.0, 2.0])
        y = np.array([0.0, 0.0, 1.0, 1.0])
        t = M._fit_temperature(z, y)
        self.assertGreater(t, 0)


@unittest.skipUnless(os.environ.get("STL_DATA_DIR"), "set STL_DATA_DIR to run data-backed checks")
class RealDataTests(unittest.TestCase):
    """Checks that only make sense against the full GRID extract."""

    @classmethod
    def setUpClass(cls):
        cls.ds = load_dataset(os.environ["STL_DATA_DIR"])

    def test_dataset_scale(self):
        self.assertGreater(len(self.ds.games), 1500)
        self.assertGreater(len(self.ds.team_names), 30)

    def test_every_game_has_twenty_actions(self):
        self.assertTrue(all(len(g.actions) == 20 for g in self.ds.games))

    def test_fearless_holds_across_dataset(self):
        repeats = 0
        for games in self.ds.by_series().values():
            if len(games) < 2:
                continue
            for i in range(len(games) - 1):
                a = {x["champ"] for x in games[i].picks()}
                b = {x["champ"] for x in games[i + 1].picks()}
                if a & b:
                    repeats += 1
                    break
        self.assertEqual(repeats, 0, "Fearless rule violated: a champion was picked twice in a series")

    def test_model_beats_coinflip_out_of_time(self):
        models = M.train_models(self.ds)
        metrics = models["metrics"]
        self.assertGreater(metrics["match"]["testAuc"], 0.6)
        self.assertGreater(metrics["draftOnly"]["testAuc"], 0.5)
        self.assertLess(metrics["match"]["testBrier"], 0.26)
        self.assertEqual(sum(b["n"] for b in metrics["match"]["calibration"]), metrics["split"]["testGames"])


if __name__ == "__main__":
    unittest.main()
