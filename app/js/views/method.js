// Method view: what the tool does, how it is validated, where it stops.
import { el, num, pct } from "../ui.js";

export function renderMethod(root, state) {
  const meta = state.meta;
  const m = state.model?.metrics || {};
  const cal = m.match?.calibration || [];

  root.replaceChildren(el("div", { class: "method" },
    el("div", {},
      el("span", { class: "eyebrow" }, "Method"),
      el("h1", {}, "How Skyline turns match data into draft decisions"),
      el("p", { class: "sub", style: "margin:8px 0 0" },
        "Three layers: a draft parser for GRID event feeds, a draft-strength model fitted on 2025 and tested on 2026, and a board that keeps the Fearless pool honest."),
    ),
    section("1 · Data", [
      el("p", {}, `Every number in this app is computed from the official GRID starter kit for this hackathon: ${num(meta.games)} complete Fearless drafts across ${num(meta.series)} series and ${num(meta.teams)} teams, ${meta.dataWindow.first} → ${meta.dataWindow.last}.`),
      el("ul", {},
        el("li", {}, `${num(meta.games)} games carry all 20 draft actions (10 bans, 10 picks); incomplete feeds are dropped rather than patched.`),
        el("li", {}, `Draft order verified action by action: ${num(meta.draftOrderCheck.checked)} drafts checked, ${meta.draftOrderCheck.mismatches} mismatches (kept, both sides still had 20 legal actions). ${meta.draftOrderCheck.draftsStartingOnRed} drafts had the team labelled red take the first pick; the tool reads the acting side from the feed instead of assuming blue starts.`),
        el("li", {}, `Fearless check: ${meta.fearlessCheck.multiGameSeries} multi-game series, ${meta.fearlessCheck.seriesWithRepeatedPick} series where a champion was picked twice — the rule holds everywhere, so the board can enforce it with confidence.`),
        el("li", {}, "Only aggregates are published (counts, rates, coefficients). Raw GRID rows never enter this repository."),
      ),
    ]),
    section("2 · Champion value and comfort", [
      el("p", {}, "A pick is scored on two things a coach can argue about:"),
      el("ul", {},
        el("li", {}, "Pick quality: the champion's empirical-Bayes shrunk win-rate advantage on the logit scale, so a 3-pick champion cannot outrank a 60-pick champion on noise alone."),
        el("li", {}, "Comfort: the drafting team's own win rate on that champion, shrunk toward the team's pick baseline. This is where a player's signature pick earns its premium."),
      ),
      el("p", {}, `Draft edge = Σ our five picks − Σ their five picks (quality), with comfort tracked separately so the two effects stay legible.`),
    ]),
    section("3 · Validation", [
      el("p", {}, "Time split, not random: the model is fitted on 2025 games and scored on 2026 games, so it never sees the future it is judged on."),
      el("table", { class: "data" },
        el("thead", {}, el("tr", {}, el("th", {}, "Model"), el("th", {}, "Train AUC"), el("th", {}, "Test AUC"), el("th", {}, "Test Brier"), el("th", {}, "Log loss"))),
        el("tbody", {},
          el("tr", {}, el("td", {}, "Draft only (quality + comfort)"), el("td", { class: "num" }, m.draftOnly?.trainAuc ?? "—"), el("td", { class: "num" }, m.draftOnly?.testAuc ?? "—"), el("td", { class: "num" }, m.draftOnly?.testBrier ?? "—"), el("td", { class: "num" }, m.draftOnly?.testLogloss ?? "—")),
          el("tr", {}, el("td", {}, "Match (Elo + draft)"), el("td", { class: "num" }, m.match?.trainAuc ?? "—"), el("td", { class: "num" }, m.match?.testAuc ?? "—"), el("td", { class: "num" }, m.match?.testBrier ?? "—"), el("td", { class: "num" }, m.match?.testLogloss ?? "—")),
          el("tr", {}, el("td", {}, "Elo only (baseline)"), el("td", { class: "num" }, "—"), el("td", { class: "num" }, m.baselines?.eloOnlyTestAuc ?? "—"), el("td", { class: "num" }, "—"), el("td", { class: "num" }, "—")),
        ),
      ),
      el("p", { class: "sub" }, `Blue side wins ${pct(m.baselines?.blueSideTestWinRate)} of test games. Temperature ${m.match?.temperature ?? "—"} keeps the match odds from being over-confident.`),
      el("table", { class: "data" },
        el("thead", {}, el("tr", {}, el("th", {}, "Predicted band (match)"), el("th", {}, "Games"), el("th", {}, "Predicted"), el("th", {}, "Observed"))),
        el("tbody", {}, cal.map((b) => el("tr", {},
          el("td", {}, `${Math.round(b.range[0] * 100)}-${Math.round(b.range[1] * 100)}%`),
          el("td", { class: "num" }, b.n),
          el("td", { class: "num" }, b.predicted == null ? "—" : pct(b.predicted)),
          el("td", { class: "num" }, b.observed == null ? "—" : pct(b.observed)),
        ))),
      ),
      el("p", {}, "Read this honestly: champion selection on its own barely decides pro games (draft-only AUC ≈ 0.5), so Skyline never sells a draft as fate. It puts the draft edge next to team strength, and it reports the sample behind every recommendation."),
    ]),
    section("4 · What it does not do", [
      el("ul", {},
        el("li", {}, "No player-tracking or positioning data: this is a draft tool, not a VOD replacement."),
        el("li", {}, "No role labels: GRID's draft feed identifies champions and drafting team, not lane assignment, so the board does not pretend to know who plays where."),
        el("li", {}, "Patch drift: champion values are estimated from the trailing 400 games, so a brand-new patch is a blind spot until it has games."),
        el("li", {}, "The opponent autopilot samples their historical tendencies; it is a sparring partner, not a prediction of their coach."),
      ),
    ]),
    section("5 · Built with JetBrains", [
      el("p", {}, "Skyline is developed as a PyCharm 2025.3 project: the module, Python SDK, code style and a dedicated inspection profile are committed under .idea/, and PyCharm's formatter was run over the whole code base with that style (log in docs/jetbrains/format-run.log). tools/format.sh and tools/inspect.sh wrap the IDE so the same checks run headless; TOOLING.md records exactly what each tool did, including where a full inspection run needs more memory than this build machine had."),
      el("p", { class: "sub" }, "Skyline is an independent hackathon project. Team names and match data belong to their owners; no Riot or Cloud9 artwork is used."),
    ]),
  ));
}

function section(title, children) {
  return el("div", { class: "panel" }, el("div", { class: "panel-head" }, el("h2", {}, title)), el("div", { class: "panel-body prose" }, children));
}
