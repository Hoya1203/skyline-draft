"""Turn GRID draft rows into coach-facing scouting profiles (aggregates only)."""
from __future__ import annotations

from collections import Counter, defaultdict

from .core import Dataset, Game
from .model import wilson_low

MIN_MATCHUP_GAMES = 2
TOP_PICKS = 40
TOP_BANS = 40


def _rate(wins: int, n: int) -> float:
    return round(wins / n, 4) if n else 0.0


def _series_of(games: list[Game]) -> dict[str, list[Game]]:
    out: dict[str, list[Game]] = defaultdict(list)
    for g in games:
        out[g.series_id].append(g)
    for v in out.values():
        v.sort(key=lambda g: g.number)
    return out


def team_profile(dataset: Dataset, team_id: str, values: dict, elo: dict | None = None) -> dict:
    games = dataset.team_games(team_id)
    series = _series_of(games)
    wins = sum(1 for g in games if g.winner_id == team_id)
    name = dataset.team_names.get(team_id, team_id)

    # ---- picks / bans
    pick_counts: Counter = Counter()
    pick_wins: Counter = Counter()
    pick_seq: Counter = Counter()
    g12: Counter = Counter()
    g3: Counter = Counter()
    ban_counts: Counter = Counter()
    ban_first_phase: Counter = Counter()
    ban_second_phase: Counter = Counter()
    first_picks: Counter = Counter()

    for g in games:
        for a in g.picks_for(team_id):
            c = a["champ"]
            pick_counts[c] += 1
            pick_wins[c] += 1 if g.winner_id == team_id else 0
            pick_seq[c] += a["seq"]
            if g.number <= 2:
                g12[c] += 1
            else:
                g3[c] += 1
            if a["seq"] in (7, 12):
                first_picks[c] += 1
        for a in g.bans():
            if a["team_id"] != team_id:
                continue
            c = a["champ"]
            ban_counts[c] += 1
            if a["seq"] <= 6:
                ban_first_phase[c] += 1
            else:
                ban_second_phase[c] += 1

    total_picks = sum(pick_counts.values()) or 1
    total_bans = sum(ban_counts.values()) or 1
    picks = [{
        "champ": c, "n": n, "wins": pick_wins[c], "winRate": _rate(pick_wins[c], n),
        "wilsonLow": round(wilson_low(pick_wins[c], n), 3),
        "share": round(n / total_picks, 4), "value": values.get(c, 0.0),
        "avgSeq": round(pick_seq[c] / n, 1),
        "firstPickShare": round(first_picks[c] / n, 3),
        "g12": g12[c], "g3": g3[c],
    } for c, n in pick_counts.most_common(TOP_PICKS)]
    bans = [{
        "champ": c, "n": n, "share": round(n / total_bans, 4),
        "firstPhaseShare": round(ban_first_phase[c] / n, 3),
        "secondPhase": ban_second_phase[c],
    } for c, n in ban_counts.most_common(TOP_BANS)]

    # ---- by game number / side
    by_gn = []
    for n in range(1, 6):
        sub = [g for g in games if g.number == n]
        if not sub:
            continue
        w = sum(1 for g in sub if g.winner_id == team_id)
        if sub[0].blue_id == team_id:
            blue = w
        by_gn.append({"n": n, "games": len(sub), "wins": w, "winRate": _rate(w, len(sub))})
    sides = {}
    for side in ("blue", "red"):
        sub = [g for g in games if g.side_of(team_id) == side]
        w = sum(1 for g in sub if g.winner_id == team_id)
        sides[side] = {"games": len(sub), "wins": w, "winRate": _rate(w, len(sub))}

    # ---- fearless profile
    multi = [s for s in series.values() if len(s) >= 2]
    unique_per_series = [len({a["champ"] for g in s for a in g.picks_for(team_id)}) for s in multi]
    repeats = 0
    for s in multi:
        seen: set[str] = set()
        for g in s:
            champs = {a["champ"] for a in g.picks_for(team_id)}
            if champs & seen:
                repeats += 1
                break
            seen |= champs

    def avg_value(gn_max: int, gn_min: int = 1) -> float | None:
        picked = [a["champ"] for g in games if gn_min <= g.number <= gn_max for a in g.picks_for(team_id)]
        if not picked:
            return None
        return round(sum(values.get(c, 0.0) for c in picked) / len(picked), 4)

    early_gn = [g for g in games if g.number <= 2]
    late_gn = [g for g in games if g.number >= 3]
    early_w = sum(1 for g in early_gn if g.winner_id == team_id)
    late_w = sum(1 for g in late_gn if g.winner_id == team_id)
    v_early, v_late = avg_value(2), avg_value(5, 3)

    fearless = {
        "seriesWithMultipleGames": len(multi),
        "avgUniquePicksPerSeries": round(sum(unique_per_series) / len(unique_per_series), 2) if unique_per_series else None,
        "seriesWithRepeatedPick": repeats,
        "winRateEarly": _rate(early_w, len(early_gn)),
        "gamesEarly": len(early_gn),
        "winRateLate": _rate(late_w, len(late_gn)),
        "gamesLate": len(late_gn),
        "avgPickValueEarly": v_early,
        "avgPickValueLate": v_late,
        "valueErosion": round(v_late - v_early, 4) if (v_early is not None and v_late is not None) else None,
    }

    # ---- head-to-head
    opponents: dict[str, list[Game]] = defaultdict(list)
    for g in games:
        opponents[g.opponent_of(team_id)].append(g)
    matchups = []
    for opp_id, og in opponents.items():
        w = sum(1 for g in og if g.winner_id == team_id)
        their_picks = Counter(a["champ"] for g in og for a in g.picks_for(team_id))
        their_bans = Counter(a["champ"] for g in og for a in g.bans() if a["team_id"] == team_id)
        opp_bans = Counter(a["champ"] for g in og for a in g.bans() if a["team_id"] == opp_id)
        matchups.append({
            "opponentId": opp_id,
            "opponentName": dataset.team_names.get(opp_id, opp_id),
            "games": len(og), "wins": w, "winRate": _rate(w, len(og)),
            "series": len({g.series_id for g in og}),
            "ourPicks": [[c, n] for c, n in their_picks.most_common(8)],
            "ourBans": [[c, n] for c, n in their_bans.most_common(8)],
            "theirBans": [[c, n] for c, n in opp_bans.most_common(8)],
        })
    matchups.sort(key=lambda m: (-m["games"], m["opponentName"]))

    dates = [g.started for g in games if g.started]
    profile = {
        "id": team_id,
        "name": name,
        "games": len(games),
        "series": len(series),
        "wins": wins,
        "winRate": _rate(wins, len(games)),
        "winRateWilsonLow": round(wilson_low(wins, len(games)), 3),
        "firstGame": min(dates).date().isoformat() if dates else None,
        "lastGame": max(dates).date().isoformat() if dates else None,
        "patches": sorted({g.patch for g in games if g.patch}),
        "events": sorted({g.event.split(" - ")[0] for g in games if g.event}),
        "elo": elo.get(team_id) if elo else None,
        "byGameNumber": by_gn,
        "bySide": sides,
        "picks": picks,
        "bans": bans,
        "firstPicks": [[c, n] for c, n in first_picks.most_common(6)],
        "fearless": fearless,
        "matchups": matchups,
        "totals": {"picks": total_picks, "bans": total_bans,
                   "pickWins": sum(pick_wins.values()),
                   "pickWinRate": _rate(sum(pick_wins.values()), total_picks)},
    }
    profile["insights"] = profile_insights(profile, matchups)
    return profile


def profile_insights(profile: dict, matchups: list[dict]) -> list[dict]:
    """Evidence-backed one-liners a coach can read in five seconds."""
    out = []
    picks = profile["picks"]
    bans = profile["bans"]
    fl = profile["fearless"]

    if picks:
        top = picks[0]
        out.append({
            "kind": "pick",
            "headline": f"{top['champ']} first out of their hands",
            "detail": f"{top['n']} picks in {profile['games']} games ({top['n'] / max(profile['games'], 1) * 100:.0f}% of games), {top['wins']}-{top['n'] - top['wins']} ({top['winRate'] * 100:.0f}% WR).",
            "evidence": f"{profile['series']} series",
        })
    if bans:
        b = bans[0]
        out.append({
            "kind": "ban",
            "headline": f"They ban {b['champ']} most",
            "detail": f"{b['n']} bans ({b['share'] * 100:.0f}% of their bans, {b['firstPhaseShare'] * 100:.0f}% in the first ban phase, {b['n'] / max(profile['games'], 1) * 100:.0f}% of games).",
            "evidence": f"{profile['totals']['bans']} bans observed",
        })
    if fl["gamesLate"] >= 6:
        delta = (fl["winRateLate"] - fl["winRateEarly"]) * 100
        out.append({
            "kind": "fearless",
            "headline": f"Game 3+ is where they {'drop' if delta < 0 else 'hold'}",
            "detail": f"{fl['winRateEarly'] * 100:.0f}% WR in Games 1-2 ({fl['gamesEarly']} games) vs {fl['winRateLate'] * 100:.0f}% in Game 3+ ({fl['gamesLate']} games), {delta:+.0f} pts.",
            "evidence": f"{fl['seriesWithMultipleGames']} multi-game series",
        })
    if fl["valueErosion"] is not None and abs(fl["valueErosion"]) >= 0.02:
        direction = "falls" if fl["valueErosion"] < 0 else "rises"
        out.append({
            "kind": "pool",
            "headline": f"Their pick quality {direction} once the pool shrinks",
            "detail": f"Mean champion draft value {fl['avgPickValueEarly']:+.3f} in Games 1-2 vs {fl['avgPickValueLate']:+.3f} in Game 3+ ({fl['valueErosion']:+.3f}).",
            "evidence": "Fearless pool, all 2025-26 games",
        })
    if fl["avgUniquePicksPerSeries"] is not None:
        out.append({
            "kind": "pool",
            "headline": f"{fl['avgUniquePicksPerSeries']:.1f} unique champions per series",
            "detail": f"Across {fl['seriesWithMultipleGames']} multi-game series; {fl['seriesWithRepeatedPick']} series reused a champion.",
            "evidence": "Fearless rule check",
        })
    if matchups:
        m = matchups[0]
        out.append({
            "kind": "h2h",
            "headline": f"Most played: {m['opponentName']} ({m['games']} games)",
            "detail": f"{m['wins']}-{m['games'] - m['wins']} ({m['winRate'] * 100:.0f}% WR) across {m['series']} series.",
            "evidence": "Head-to-head sample",
        })
    return out
