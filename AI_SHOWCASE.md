# How AI and JetBrains tooling built Skyline

*Bonus entry — Best AI-Powered Workflow Story*

Skyline was built in one working session with an AI coding agent (Claude) doing the
implementation and a **JetBrains PyCharm 2025.3** project acting as the harness: the
project definition, the code style and the inspection profile are committed, and the
IDE's own tools were run over the result.

This is the honest breakdown of what the AI did, what the JetBrains tool did, and the
numbers each produced.

## The shape of the work

| Phase | AI agent | JetBrains IDE |
| --- | --- | --- |
| Data | Read the GRID starter kit docs, wrote a streaming `.zst` parser, downloaded 745 LoL series feeds, extracted 35,157 draft actions | Project skeleton + SDK so the pipeline could run as a module |
| Analysis | Built the aggregate layer (pick/ban tendencies, Fearless erosion, head-to-head) and the NumPy model (Elo, empirical-Bayes champion value, logistic regression, temperature calibration) | Committed code style and inspection profile; formatter normalised every file |
| Product | Wrote the static app — draft engine, autopilot, recommender, four views — with no framework | — |
| Verification | 20 Python tests and 17 in-browser tests, including Python↔JavaScript numeric parity | Formatter run over the whole repo (105 files) as the last gate before commit |

## The three places the workflow paid off

**1. Reading a 1.4 GB data format from a README.**
The starter kit ships zstd-compressed JSON Lines with 50-150× expansion. The agent read
the format, wrote a streaming parser (nothing decompressed to disk), and turned 745
series into 35,157 draft rows in about three minutes. The first version silently lost
1.3% of actions because some events omit the game id; the fix was to attribute actions
by sequence instead of by event metadata, and the pipeline now asserts that every kept
game has exactly 20 actions.

**2. Verifying a rule instead of assuming it.**
The obvious way to build a Fearless draft board is to trust the rule. The agent instead
measured it: across 564 multi-game series, zero champions were picked twice in the same
series. That single check turned a guess into a documented fact (and surfaced a second
one: 241 drafts start with the team GRID labels *red*, so the engine reads the acting
side from the feed).

**3. Holding the honesty line on the model.**
The first draft-strength model scored AUC 0.67 in-sample and 0.53 out of time — a
classic leak. Rewriting the champion values as rolling, prior-only estimates and adding
temperature calibration produced an honest 0.535, and the product was then designed
around that number instead of hiding it: the draft edge sits next to team strength, and
the Method page prints the calibration table including the bins where the model is
wrong.

## What the AI was *not* allowed to do

Every product claim in the app is generated from the aggregate tables, not written by
hand — no number in a scouting brief exists without a count, a record and a sample size
behind it. The same rule applied to this document.

## Reproduce

```bash
STL_DATA_DIR=../grid python3 -m pipeline.build     # re-fit everything
python3 -m unittest discover -s pipeline/tests -t .
python3 tests/run_browser_tests.py                 # 17/17
tools/format.sh                                    # PyCharm formatter, committed style
```

## Numbers from the session

| | |
| --- | --- |
| GRID series parsed | 745 |
| Draft actions extracted | 35,157 |
| Complete drafts analysed | 1,718 |
| Model features fitted | 3 (Elo gap, pick quality, comfort) |
| Tests | 20 Python + 17 browser, all green |
| Files formatted by PyCharm | 105 |
| App size | 4 static views, 0 runtime dependencies, 663 KB of JSON data |
