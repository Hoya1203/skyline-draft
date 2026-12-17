# Methodology

Skyline is a pre-match tool for a League of Legends coaching staff. It answers three
questions from the official GRID match data of the Cloud9 × JetBrains hackathon:
**what does this opponent do in draft, how does Fearless change it, and what should we
do about it** — with the sample behind every claim.

## 1. Data pipeline

```
GRID series feeds (.jsonl.zst, one per series)
        │  pipeline/parse.py       stream, no full decompression
        ▼
draft_actions.csv   one row per ban/pick: series, game, sequence 1-20, team, side, champion
games_parsed.csv    one row per game: teams, sides, patch, date, winner
        │  pipeline/build.py       joins, validates, aggregates, fits the model
        ▼
app/data/*.json     aggregates only (counts, rates, coefficients) — nothing raw
```

Feeds stay wherever the operator keeps them (`STL_DATA_DIR`), outside this repository.
`pipeline/parse.py --out` writes its CSVs there too. The licence forbids redistribution
of the feeds or extracts, so the repo carries the code and the aggregates, not the data.

### What survives the join

| Step | Result |
| --- | --- |
| Games in the LoL index | 1,741 |
| Games with all 20 draft actions and a winner | **1,718** kept (incomplete feeds are dropped, not patched) |
| Series represented | 741 |
| Teams | 45 |
| Champions seen | 156 |
| Window | 2025-01-15 → 2026-10-13 (28 patches) |

### Two validations before any number is trusted

1. **Draft order.** Every one of the 1,718 drafts is checked against the pro order
   (ban 1-6 alternating, pick 7-12 in the 1-2-2-2-1 pattern, ban 13-16, pick 17-20).
   Two drafts deviate in side labelling; both still contain 20 legal actions and are
   kept. 241 drafts have the team GRID labels *red* take the first pick, so the engine
   reads the acting side from the feed rather than assuming blue picks first.
2. **Fearless.** Across 564 multi-game series, the number of series in which a champion
   was picked in two different games is **0**. The rule is real in this data, which is
   what allows the draft room to lock the pool without a manual override.

## 2. Champion value ("pick quality")

For a champion *c* with *w* wins in *n* picks, value is an empirical-Bayes shrunk
win-rate advantage on the logit scale:

```
base      = (W + k) / (N + 2k)                     # league pick win rate, k = 6 games of prior
shrunk_c  = (w_c + k·base) / (n_c + k)
value_c   = logit(shrunk_c) − logit(base)
```

`value = 0` is an average pick; `+0.20` is a clearly above-average pick. Shrinkage stops
a 3-pick champion from outranking a 60-pick champion on noise. For model features the
values are **rolling**: for each game, only the previous 400 games are used, so nothing
about the game being predicted leaks into its features. The app shows the values fitted
on all available data.

## 3. Comfort

A team's own record on a champion, shrunk toward that team's pick baseline:

```
base_team = (pickWins + 4) / (picks + 8)
comfort   = logit((w + 4·base_team) / (n + 4)) − logit(base_team)
```

This is where a player's signature pick earns a premium. It is computed identically in
Python and JavaScript (verified to 1e-6 in the browser test suite).

## 4. The models

**Draft edge** = Σ value(our five picks) − Σ value(their five picks). Comfort is tracked
separately so the two effects stay legible on the board.

**Match model** — logistic regression, features `[Elo gap per 100, draft edge, comfort
edge]`, L2 regularised, batch gradient descent in NumPy (no ML dependency). Team Elo is
game-level, K = 24, starting at 1500, computed chronologically over the whole dataset.
A temperature parameter fitted on the last 20% of the training period keeps the odds
from being over-confident.

**Evaluation protocol** — train on games before 2026-01-01, test on games after it. No
random split, no future information, no test-time refitting.

| Model | Train AUC | Test AUC | Test Brier | Test log loss |
| --- | --- | --- | --- | --- |
| Draft only (quality + comfort) | 0.545 | 0.535 | 0.247 | 0.688 |
| Match (Elo + draft) | 0.699 | 0.661 | 0.230 | 0.653 |
| Elo only | — | 0.663 | — | — |
| Blue-side base rate | — | 0.545 win rate | — | — |

Calibration on the test period (match model):

| Predicted | Games | Predicted | Observed |
| --- | --- | --- | --- |
| 0-20% | 9 | 18% | 33% |
| 20-40% | 83 | 32% | 27% |
| 40-60% | 174 | 51% | 55% |
| 60-80% | 160 | 69% | 66% |
| 80-100% | 20 | 84% | 85% |

**What this says out loud:** draft alone is a weak predictor (AUC ≈ 0.53) and adds
almost nothing on top of Elo (0.661 vs 0.663). That is the honest result, and the product
is built around it — the tool never claims a draft decides a game. It quantifies the
draft edge, shows team strength next to it, and spends its effort on the part a coach can
actually act on: the opponent's tendencies, the Fearless pool, and the ban/pick decision
in front of them.

## 5. The draft engine

* 20-step order, verified against the data (`app/js/engine.js`).
* Availability = champions picked earlier in the series ∪ champions used in this game
  (picks or bans). Bans are not remembered across games — that is the Fearless rule in
  this dataset, not an assumption.
* Opponent autopilot: weighted sample over the top 12 legal candidates, weight =
  their phase-adjusted pick rate (or ban rate), plus a small bump for league-wide draft
  value and comfort. Deterministic when given a seeded RNG, which is what the tests use.
* Recommendations: for bans, their pick rate in the current phase × comfort × champion
  value; for our picks, champion value + 0.55 × comfort + recent record. Each card shows
  the count, the record and the phase sample it came from.

## 6. Limitations

* **Draft feed only.** No positions, no VOD, no player tracking. Lane assignment is not
  in the feed, so the board does not pretend to know who plays where.
* **Patch drift.** Rolling values lag a brand-new patch until it has games.
* **Small samples at the tails.** Game 5 samples are thin (30 games in the dataset); the
  UI prints `n` next to every rate and Wilson lower bounds on small win rates.
* **Autopilot is a sparring partner**, not a model of the opposing coach.
* **Two draft-order outliers** are kept and disclosed rather than silently dropped.

## 7. Where each category requirement is met

Category 2 asks for a draft-preparation platform that removes spreadsheet chaos or
accelerates pre-match prep, following either the *Automated Macro Scouting Tool* or the
*Modular Draft Organizer supporting Fearless Draft rules* blueprint. Skyline combines
the two:

* **Draft tendency analysis** — pick/ban tendencies by phase, head-to-head, evidence counts.
* **Modular draft organizer** — a 20-step board with the real Fearless pool carried across
  games 1-5, opponent autopilot, undo, per-game reset, and a series view.
* **"How to win" output** — model-ranked bans and picks with their sample, plus a
  downloadable brief for the team channel.
* **Live draft impact** — win odds recomputed from the current board state, with the
  draft edge and comfort edge shown separately.

No GRID data is redistributed; the tool reads it where the operator keeps it.
