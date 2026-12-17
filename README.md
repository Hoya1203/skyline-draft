# Skyline — Fearless Draft Room

**Scout the opponent, then draft against them in the same window.** Skyline turns the
official GRID match data from the Cloud9 × JetBrains hackathon into a pre-match tool
for a professional League of Legends coaching staff: opponent tendencies with their
sample sizes attached, and a Fearless-draft board that knows the shrinking pool.

- Live app: **https://skyline-draft.pages.dev/**
- Category: **2 — LoL Macro Scouting & Draft Management System**
- Built with: **JetBrains PyCharm 2025.3** (project, formatter, inspection profile)

![Scouting report](docs/screenshots/scout.png)

## Why a coach would open it

Before a series a coach has to answer four questions fast. Skyline answers each one
from data instead of memory:

| Coach question | What Skyline shows |
| --- | --- |
| What do they ban, and when? | Ban list ranked by count, plus the share spent in the first ban phase (sequence 1-6). |
| What do they fall back on? | Pick list with record, win rate and the champion's league-wide draft value, split by Games 1-2 vs Game 3+. |
| Where does Fearless hurt them? | Unique picks per series, win rate and mean pick value by game number, and the series where the pool finally bit. |
| What should we do about it? | Ranked ban/pick suggestions, each one carrying the games behind it, on a board that enforces the pool. |

## What is in the app

**Scout** — pick any of the 45 teams in the dataset (Cloud9 Kia is pinned as *us*).
You get an evidence-backed report: headline numbers, six insight cards, pick and ban
bar charts, a win-rate-by-game chart, the Fearless value curve, and head-to-head with
Cloud9 Kia when the two teams actually met.

**Draft room** — a full best-of-5 Fearless series. The board runs the real 20-action
pro draft order, bans and picks in sequence, and locks every champion used earlier in
the series. The opponent autopilot drafts from their own historical tendencies, so the
sparring partner behaves like the team you scouted. Live odds update with each pick.

**Brief** — the same analysis as a plain-text scouting brief you can paste into the
team channel, copy or download as Markdown. Regenerated from the aggregate tables, so
it works for any opponent, not just the one in the screenshots.

**Method** — the data, the model, the validation and the limits, in the app itself.

## Data

| | |
| --- | --- |
| Source | GRID official esports data, Cloud9 × JetBrains Sky's The Limit 2026 starter kit |
| Coverage | 1,718 complete Fearless drafts · 741 series · 45 teams · 156 champions · 2025-01-15 → 2026-10-13 |
| Events | LCK, LEC, LCS, LTA North, LTA South, LTA Cross-Conference |
| Published here | Aggregates only — counts, rates, fitted coefficients (`app/data/*.json`) |

The GRID data itself is licensed for building this hackathon project only. It is not
redistributed here: no event feed, decompressed extract or database is committed. The
repository ships the pipeline that reads the data locally plus the aggregate outputs
the app needs.

**Fearless check.** Before trusting the rule, the pipeline verifies it: across the 564
multi-game series in the dataset, a champion was picked twice *within the same series*
exactly 0 times. The board can therefore enforce the pool with confidence.

## Reproduce it

```bash
# 1. data (clone the starter kit next to this repo, never inside it)
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git ../grid
cd ../grid && git sparse-checkout set meta lol && cd -

# 2. parse the feeds into draft rows (stays outside this repo)
python3 ../grid/scripts/parse_drafts.py        # or: python3 pipeline/parse.py, see METHODOLOGY.md

# 3. build the app data
pip install numpy zstandard
STL_DATA_DIR=../grid python3 -m pipeline.build

# 4. serve the app (static, no build step)
cd app && python3 -m http.server 8000          # http://localhost:8000
```

## Tests

```bash
python3 -m unittest discover -s pipeline/tests -t . -v          # 20 tests (4 need STL_DATA_DIR)
STL_DATA_DIR=../grid python3 -m unittest pipeline.tests.test_pipeline.RealDataTests -v

python3 tests/run_browser_tests.py                              # 17 in-browser tests (Playwright)
# or open /tests.html in the deployed app and read the results on screen
```

The browser suite covers the draft engine (20-step order, five picks and five bans per
side, same-game and cross-game availability), the series/pool handoff, undo, the
autopilot's determinism and legality, the recommendation contract, and numerical
parity between the JavaScript inference and the Python model (probabilities within
2e-3, comfort values within 1e-6).

## Model, in one table

Trained on 2025 games, scored out of time on 2026 games:

| Model | Test AUC | Test Brier | Log loss |
| --- | --- | --- | --- |
| Draft only (pick quality + comfort) | 0.535 | 0.247 | 0.688 |
| Match (Elo + draft) | 0.661 | 0.230 | 0.653 |
| Elo only (baseline) | 0.663 | — | — |

Read that honestly: in professional play, *who* is drafting decides far more than *what*
they drafted, so Skyline never sells a draft as fate. It reports the draft edge next to
team strength, and it shows the sample behind every suggestion — the thing a coach
actually needs before walking into a prep meeting.

## Layout

```
pipeline/            GRID parser, aggregates, Elo, champion value, model, tests
app/                 static site (no framework, no build step)
  js/engine.js       draft rules, Fearless pool, autopilot, recommendations
  js/views/          scout, draft room, brief, method
  data/              aggregates written by pipeline/build.py
tests/               Playwright runner + parity fixtures
docs/                screenshots, inspection profile run notes
.idea/               PyCharm project: SDK, module, code style, inspection profile
```

## Licence

MIT for the code (see LICENSE). Match data © GRID / their respective owners, used
under the hackathon data licence; no Riot Games or Cloud9 artwork is included, and all
team and champion names are used descriptively.
