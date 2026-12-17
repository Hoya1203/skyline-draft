// In-browser test harness: no node, no build step. Loaded by tests.html.
import {
  DRAFT_ORDER, Series, DraftEngine, autopilotChoice, comfortFor, draftMetrics,
  mulberry32, predictDraft, predictMatch, recommend, seriesUsed, teamChampionWeight,
} from "../engine.js";

const TESTS = [];
const test = (name, fn) => TESTS.push({ name, fn });

function fail(message) { throw new Error(message); }
function ok(cond, message) { if (!cond) fail(message || "expected truthy"); }
function eq(actual, expected, message) {
  if (actual !== expected) fail(`${message || "values differ"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function close(actual, expected, tol, message) {
  if (Math.abs(actual - expected) > tol) fail(`${message || "not close"}: expected ${expected} ±${tol}, got ${actual}`);
}

const getJSON = async (p) => {
  const r = await fetch(p);
  if (!r.ok) throw new Error(`${p}: ${r.status}`);
  return r.json();
};

let ctx = null;

test("draft order is the 20-step pro sequence", () => {
  eq(DRAFT_ORDER.length, 20);
  eq(DRAFT_ORDER.filter((s) => s.kind === "ban").length, 10);
  eq(DRAFT_ORDER.filter((s) => s.kind === "pick").length, 10);
  eq(DRAFT_ORDER[0].side, "blue");
  eq(DRAFT_ORDER[6].seq, 7);
  eq(DRAFT_ORDER[19].seq, 20);
});

test("each side gets five picks and five bans", () => {
  const e = new DraftEngine();
  fill(e, ctx);
  ok(e.isComplete, "draft should be complete after 20 actions");
  eq(e.picks("blue").length, 5);
  eq(e.picks("red").length, 5);
  eq(e.bans("blue").length, 5);
  eq(e.bans("red").length, 5);
});

test("a used champion cannot be picked or banned again in the same game", () => {
  const e = new DraftEngine();
  e.apply("Ahri");
  const again = e.apply("Ahri");
  eq(again.ok, false);
  eq(again.reason, "unavailable");
});

test("Fearless: champions from earlier games are locked out", () => {
  const e = new DraftEngine({ priorPicks: ["Vi", "Azir"] });
  ok(!e.isAvailable("Vi"), "Vi should be unavailable from a previous game");
  eq(e.apply("Vi").ok, false);
  ok(e.isAvailable("Rell"));
});

test("series carries the pool into the next game", () => {
  const s = new Series(5);
  fill(s.current, ctx, 11);
  const used = s.current.allPicks();
  eq(used.length, 10);
  ok(s.nextGame(), "should advance to game 2");
  for (const champ of used) ok(!s.current.isAvailable(champ), `${champ} should be locked in game 2`);
  eq(seriesUsed(s).length, 10);
});

test("undo returns the last action and frees the champion", () => {
  const e = new DraftEngine();
  e.apply("Rell");
  const undone = e.undo();
  eq(undone.champ, "Rell");
  ok(e.isAvailable("Rell"));
  eq(e.actions.length, 0);
});

test("opponent autopilot is deterministic per seed and stays legal", () => {
  const a = new DraftEngine();
  const b = new DraftEngine();
  for (let i = 0; i < 6; i += 1) {
    const ca = autopilotChoice(ctx.oppProfile, a, a.step.side, { gameNumber: 1, champions: ctx.champions, rng: mulberry32(100 + i) });
    const cb = autopilotChoice(ctx.oppProfile, b, b.step.side, { gameNumber: 1, champions: ctx.champions, rng: mulberry32(100 + i) });
    eq(ca, cb, "same seed should give the same choice");
    ok(a.isAvailable(ca), "autopilot must pick an available champion");
    a.apply(ca); b.apply(cb);
  }
});

test("autopilot reproduces the opponent's most-picked champion often", () => {
  const top = ctx.oppProfile.picks[0].champ;
  let hits = 0;
  for (let seed = 0; seed < 40; seed += 1) {
    const e = new DraftEngine();
    let guard = 0;
    while (e.step && guard < 20) {
      const champ = autopilotChoice(ctx.oppProfile, e, e.step.side, { gameNumber: 1, champions: ctx.champions, rng: mulberry32(seed * 13 + guard) });
      if (!champ) break;
      e.apply(champ);
      guard += 1;
    }
    if (e.allPicks().includes(top)) hits += 1;
  }
  ok(hits >= 10, `expected ${top} in a good share of simulated drafts, saw ${hits}/40`);
});

test("ban recommendations cite a real sample", () => {
  const e = new DraftEngine();
  const rec = recommend({ engine: e, ourSide: "blue", ourProfile: ctx.ourProfile, oppProfile: ctx.oppProfile, champions: ctx.champions, gameNumber: 1 });
  eq(rec.reason, "ban");
  ok(rec.bans.length >= 3, "expected at least three ban suggestions");
  for (const r of rec.bans) {
    ok(/\d/.test(r.why), `reason must carry numbers: ${r.why}`);
    ok(r.evidence.length > 0, "evidence line required");
  }
});

test("pick recommendations are ordered by score", () => {
  const e = new DraftEngine();
  const fillers = ["Rell", "Jinx", "Gnar", "Varus", "Azir", "Rakan"];
  while (e.step && e.step.kind !== "pick") e.apply(fillers[e.actions.length]);
  eq(e.step.kind, "pick");
  const picks = recommend({ engine: e, ourSide: e.step.side, ourProfile: ctx.ourProfile, oppProfile: ctx.oppProfile, champions: ctx.champions, gameNumber: 1 }).picks;
  ok(picks.length > 0);
  for (let i = 1; i < picks.length; i += 1) ok(picks[i - 1].score >= picks[i].score, "recommendations must be sorted");
});

test("opponent turn returns a read, not our recommendation", () => {
  const e = new DraftEngine();
  const rec = recommend({ engine: e, ourSide: "red", ourProfile: ctx.ourProfile, oppProfile: ctx.ourProfile, champions: ctx.champions, gameNumber: 1 });
  eq(rec.reason, "opponent-turn");
  ok(rec.preview.length > 0 && rec.bans.length === 0);
});

test("draft quality rises when our picks are stronger", () => {
  const sorted = Object.keys(ctx.champions).sort((a, b) => (ctx.champions[b].value || 0) - (ctx.champions[a].value || 0));
  const best = sorted[0];
  const worst = sorted[sorted.length - 1];
  const fillers = ["Aatrox", "Ahri", "Azir", "Bard", "Braum", "Caitlyn"];
  const e1 = new DraftEngine();
  const e2 = new DraftEngine();
  while (e1.step && e1.step.kind !== "pick") e1.apply(fillers[e1.actions.length]);
  while (e2.step && e2.step.kind !== "pick") e2.apply(fillers[e2.actions.length]);
  e1.apply(best); e2.apply(worst);
  const args = { ourSide: "blue", ourProfile: ctx.ourProfile, oppProfile: ctx.oppProfile, champions: ctx.champions, ourElo: 1500, oppElo: 1500, model: ctx.model };
  const m1 = draftMetrics({ ...args, engine: e1 });
  const m2 = draftMetrics({ ...args, engine: e2 });
  ok(m1.quality > m2.quality, `${best} should outscore ${worst}`);
});

test("a series reset clears the Fearless pool", () => {
  const s = new Series(3);
  fill(s.current, ctx, 5);
  s.nextGame();
  s.resetSeries();
  eq(s.gameIndex, 0);
  eq(s.current.actions.length, 0);
  eq(seriesUsed(s).length, 0);
});

test("team pick weights favour the champion they actually pick", () => {
  const picks = ctx.oppProfile.picks;
  ok(teamChampionWeight(ctx.oppProfile, picks[0].champ, 1) > teamChampionWeight(ctx.oppProfile, picks[picks.length - 1].champ, 1));
});

test("comfort matches the Python pipeline (shrinkage prior 4)", () => {
  let checked = 0;
  for (const row of ctx.comfortFixtures) {
    const profile = row.teamId === ctx.c9.id ? ctx.ourProfile : row.teamId === ctx.opp.id ? ctx.oppProfile : null;
    if (!profile) continue;
    if (!profile.picks.find((p) => p.champ === row.champ)) continue;
    close(comfortFor(profile, row.champ), row.comfort, 1e-6, `comfort ${row.champ}`);
    checked += 1;
  }
  ok(checked >= 3, `expected at least three comfort comparisons, did ${checked}`);
});

test("model inference matches Python predictions", () => {
  ok(ctx.parity.length > 10, "parity fixtures present");
  for (const row of ctx.parity) {
    const q = row.blue.reduce((s, c) => s + (ctx.champions[c]?.value || 0), 0)
      - row.red.reduce((s, c) => s + (ctx.champions[c]?.value || 0), 0);
    close(q, row.draftScore, 1e-3, "draft score parity");
    close(predictDraft(row.draftScore, row.comfort, ctx.model), row.pDraft, 2e-3, "pDraft parity");
    close(predictMatch(row.eloBlue, row.eloRed, row.draftScore, row.comfort, ctx.model), row.pMatch, 2e-3, "pMatch parity");
  }
});

test("model file carries the validation it claims", () => {
  ok(ctx.model.metrics.match.testAuc > 0.6, "match model should clear 0.6 AUC out of time");
  ok(ctx.model.metrics.draftOnly.testAuc > 0.5, "draft-only model should beat a coin flip");
  const bins = ctx.model.metrics.match.calibration;
  eq(bins.reduce((s, b) => s + b.n, 0), ctx.model.metrics.split.testGames);
});

function fill(engine, context, seed = 7) {
  let guard = 0;
  while (engine.step && guard < 40) {
    const champ = autopilotChoice(context.oppProfile, engine, engine.step.side, { gameNumber: 1, champions: context.champions, rng: mulberry32(seed + guard) });
    if (!champ) break;
    engine.apply(champ);
    guard += 1;
  }
}

async function loadContext() {
  const [champions, model, teams, parity, comfortFixtures] = await Promise.all([
    getJSON("data/champions.json"), getJSON("data/model.json"), getJSON("data/teams.json"),
    getJSON("data/fixtures/parity.json"), getJSON("data/fixtures/comfort.json"),
  ]);
  const c9 = teams.find((t) => /cloud9 kia/i.test(t.name));
  const opp = teams.find((t) => t.id !== c9.id && t.games > 40);
  const [ourProfile, oppProfile] = await Promise.all([
    getJSON(`data/profiles/${c9.id}.json`), getJSON(`data/profiles/${opp.id}.json`),
  ]);
  return { champions, model, teams, parity, comfortFixtures, c9, opp, ourProfile, oppProfile };
}

function render(results) {
  const box = document.getElementById("results");
  const passed = results.filter((r) => r.ok).length;
  document.getElementById("summary").innerHTML = results.length
    ? `<span class="${passed === results.length ? "ok" : "bad"}">${passed}/${results.length} passed</span>`
    : "no tests ran";
  box.replaceChildren(...results.map((r) => {
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML = `<span class="${r.ok ? "ok" : "bad"}">${r.ok ? "PASS" : "FAIL"}</span>
      <span class="name"></span>${r.err ? '<span class="err"></span>' : ""}`;
    row.querySelector(".name").textContent = r.name;
    if (r.err) row.querySelector(".err").textContent = r.err;
    return row;
  }));
}

async function main() {
  const results = [];
  try {
    ctx = await loadContext();
  } catch (err) {
    window.__testResults = { results: [{ name: "load data", ok: false, err: String(err) }], done: true };
    render(window.__testResults.results);
    return;
  }
  for (const t of TESTS) {
    try {
      await t.fn();
      results.push({ name: t.name, ok: true });
    } catch (err) {
      results.push({ name: t.name, ok: false, err: String(err && err.message ? err.message : err) });
    }
  }
  window.__testResults = { results, done: true };
  render(results);
}

main();
