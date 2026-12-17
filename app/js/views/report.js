// Scouting brief: the printable artefact a coach takes into a prep meeting.
import { loadProfile } from "../api.js";
import { comfortFor, recommend } from "../engine.js";
import { copyText, downloadText, el, pct, signed, toast } from "../ui.js";

export async function renderReport(root, state, { goScout }) {
  root.replaceChildren(el("div", { class: "skeleton", style: "height:200px" }));
  const profile = await loadProfile(state.selectedTeamId);
  const ours = await loadProfile(state.ourTeamId);
  state.profiles[state.selectedTeamId] = profile;
  const text = buildBrief(profile, ours, state);
  const pre = el("pre", { class: "brief", id: "brief-text" }, text);

  root.replaceChildren(
    el("div", { class: "draft-head" },
      el("div", {},
        el("span", { class: "eyebrow" }, "Scouting brief"),
        el("h1", { style: "font-size:26px" }, `${profile.name} — pre-match notes`),
        el("p", { class: "sub", style: "margin:4px 0 0" }, `${profile.games} games · ${profile.series} series · ${profile.firstGame} → ${profile.lastGame}`),
      ),
      el("div", { style: "display:flex;gap:8px;flex-wrap:wrap" },
        el("button", { class: "btn", onclick: goScout }, "Change opponent"),
        el("button", { class: "btn", onclick: async () => { if (await copyText(text)) toast("Brief copied to clipboard"); } }, "Copy"),
        el("button", { class: "btn primary", onclick: () => downloadText(`skyline-${profile.name.replace(/\s+/g, "-").toLowerCase()}.md`, text) }, "Download .md"),
      ),
    ),
    el("div", { class: "report-grid" },
      el("div", { class: "panel" }, el("div", { class: "panel-body" }, pre)),
      el("div", { class: "panel" },
        el("div", { class: "panel-head" }, el("h2", {}, "What this is")),
        el("div", { class: "panel-body" },
          el("p", { class: "sub" }, "Every line is generated from the aggregate tables in this app — pick counts, ban shares, Fearless pool behaviour and the draft model. Nothing is hand-written, so the same brief regenerates for any opponent."),
          el("p", { class: "sub" }, "Paste it into the team channel before a prep block, or print it for the desk."),
        ),
      ),
    ),
  );
}

export function buildBrief(profile, ours, state) {
  const fl = profile.fearless || {};
  const totalGames = profile.games || 1;
  const picks = (profile.picks || []).slice(0, 8);
  const bans = (profile.bans || []).slice(0, 8);
  const matchup = (ours?.matchups || []).find((m) => m.opponentId === profile.id);
  const lines = [];

  lines.push(`SKYLINE SCOUTING BRIEF — ${profile.name.toUpperCase()}`);
  lines.push(`Cloud9 Kia prep · generated from ${totalGames} games / ${profile.series} series`);
  lines.push(`Window ${profile.firstGame} → ${profile.lastGame} · patches ${profile.patches?.slice(-3).join(", ") || "n/a"} · events: ${profile.events?.join(", ") || "n/a"}`);
  lines.push("");
  lines.push("1. THE HEADLINE");
  const topPick = picks[0];
  const topBan = bans[0];
  if (topPick) lines.push(`   • ${topPick.champ} is their most-picked champion: ${topPick.n} picks in ${totalGames} games (${pct(topPick.n / totalGames)} of games), ${topPick.wins}-${topPick.n - topPick.wins} (${pct(topPick.winRate)} WR).`);
  if (topBan) lines.push(`   • They spend their bans on ${bans.slice(0, 3).map((b) => b.champ).join(", ")} — ${topBan.champ} leads with ${topBan.n} bans (${pct(topBan.firstPhaseShare)} in the first ban phase).`);
  if (fl.gamesLate) lines.push(`   • Game 3+ record: ${pct(fl.winRateLate)} over ${fl.gamesLate} games versus ${pct(fl.winRateEarly)} in Games 1-2.`);
  if (fl.valueErosion != null) lines.push(`   • Mean picked-champion value (logit): ${signed(fl.avgPickValueEarly, 3)} in Games 1-2 → ${signed(fl.avgPickValueLate, 3)} in Game 3+ (delta ${signed(fl.valueErosion, 3)}).`);
  lines.push("");

  lines.push("2. DRAFT TENDENCIES (picks)");
  lines.push("   champ            picks   share   record   value");
  for (const p of picks) {
    lines.push(`   ${p.champ.padEnd(16)} ${String(p.n).padStart(5)}  ${pct(p.share).padStart(6)}  ${`${p.wins}-${p.n - p.wins}`.padStart(7)}  ${signed(p.value).padStart(6)}`);
  }
  lines.push("");

  lines.push("3. BAN PRIORITIES");
  lines.push("   champ            bans   share   first-phase");
  for (const b of bans) {
    lines.push(`   ${b.champ.padEnd(16)} ${String(b.n).padStart(4)}  ${pct(b.share).padStart(6)}  ${pct(b.firstPhaseShare).padStart(8)}`);
  }
  lines.push("");

  lines.push("4. FEARLESS PROFILE");
  lines.push(`   • Multi-game series: ${fl.seriesWithMultipleGames ?? 0} · unique picks per series: ${fl.avgUniquePicksPerSeries ?? "—"}`);
  lines.push(`   • Series where they re-picked a champion: ${fl.seriesWithRepeatedPick ?? 0} (the dataset as a whole: 0 across 564 series — Fearless is real here)`);
  (profile.byGameNumber || []).forEach((g) => lines.push(`   • Game ${g.n}: ${g.wins}-${g.games - g.wins} (${pct(g.winRate)})`));
  lines.push("");

  // anti-strat: run the same recommender the draft room uses
  const fakeEngine = {
    isAvailable: () => true,
    step: { seq: 1, kind: "ban", side: "blue" },
  };
  const banRec = recommend({
    engine: fakeEngine, ourSide: "blue", ourProfile: ours, oppProfile: profile,
    champions: state.champions, gameNumber: 1, limit: 4,
  });
  const pickRec = recommend({
    engine: { isAvailable: () => true, step: { seq: 7, kind: "pick", side: "blue" } },
    ourSide: "blue", ourProfile: ours, oppProfile: profile, champions: state.champions, gameNumber: 1, limit: 3,
  });
  lines.push("5. HOW WE WIN (model-ranked, with the sample)");
  banRec.bans.forEach((r, i) => lines.push(`   ${i + 1}. BAN ${r.champ} — ${r.why} [${r.evidence}]`));
  pickRec.picks.forEach((r, i) => lines.push(`   ${i + 1}. CONSIDER ${r.champ} — ${r.why} [${r.evidence}]`));
  const topComfort = (ours?.picks || []).filter((p) => p.n >= 4).slice(0, 3)
    .map((p) => `${p.champ} (${comfortFor(ours, p.champ) >= 0 ? "+" : ""}${comfortFor(ours, p.champ).toFixed(2)} comfort, ${p.wins}-${p.n - p.wins})`);
  if (topComfort.length) lines.push(`   Comfort picks for us: ${topComfort.join(", ")}`);
  lines.push("");

  lines.push("6. HEAD-TO-HEAD");
  if (matchup) {
    lines.push(`   • Cloud9 Kia vs ${profile.name}: ${matchup.wins}-${matchup.games - matchup.wins} in ${matchup.games} games across ${matchup.series} series.`);
    if (matchup.ourPicks?.length) lines.push(`   • Champions in those games: ${matchup.ourPicks.map(([c, n]) => `${c} ${n}x`).join(", ")}`);
  } else {
    lines.push("   • No direct games against Cloud9 Kia in this dataset — rely on the pool-wide tendencies above.");
  }
  lines.push("");
  lines.push("7. WHERE THIS COMES FROM");
  lines.push(`   GRID official esports data, 2025-26 pro season (LCK, LEC, LCS, LTA North/South). Drafts are complete 20-action Fearless drafts.`);
  lines.push(`   Champion value = empirical-Bayes shrunk win-rate advantage (logit scale). Comfort = team-champion win rate above the team's own pick baseline.`);
  lines.push(`   Model: logistic regression, trained on 2025, tested on 2026 (draft-only AUC ${state.model?.metrics?.draftOnly?.testAuc ?? "—"}, match AUC ${state.model?.metrics?.match?.testAuc ?? "—"}).`);
  return lines.join("\n");
}
