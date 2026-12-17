// Scout view: opponent scouting report built from aggregate draft data.
import { loadProfile } from "../api.js";
import { barList, chip, clear, el, gameSplitChart, initials, num, pct, valueErosionChart } from "../ui.js";

export async function renderScout(root, state, { onSelectTeam, onOpenDraft }) {
  clear(root);
  const list = el("div", { class: "panel team-list" });
  const search = el("input", { type: "search", placeholder: "Search teams…", "aria-label": "Search teams" });
  const teamsBox = el("div", { class: "teams", role: "listbox", "aria-label": "Teams" });
  list.append(el("div", { class: "search" }, search), teamsBox);

  const main = el("div", { class: "scout-main" });
  root.append(el("div", { class: "scout-grid" }, list, main));

  const drawList = (filter = "") => {
    clear(teamsBox);
    const q = filter.trim().toLowerCase();
    state.teams
      .filter((t) => !/^TBD/i.test(t.name))
      .filter((t) => !q || t.name.toLowerCase().includes(q))
      .forEach((t) => {
        const isUs = t.id === state.ourTeamId;
        teamsBox.append(el("button", {
          class: `team-row ${t.id === state.selectedTeamId ? "is-active" : ""}`,
          role: "option",
          "aria-selected": t.id === state.selectedTeamId ? "true" : "false",
          onclick: () => onSelectTeam(t.id),
        },
          el("span", { class: "avatar" }, initials(t.name)),
          el("span", { class: "tl-name" }, t.name, isUs ? el("span", { class: "us" }, " · us") : null),
          el("span", { class: "tl-elo" }, Math.round(t.elo || 0)),
        ));
      });
  };
  search.addEventListener("input", () => drawList(search.value));
  drawList();

  const profile = await loadProfile(state.selectedTeamId);
  state.profiles[state.selectedTeamId] = profile;
  const isUs = profile.id === state.ourTeamId;
  const ours = state.profiles[state.ourTeamId];
  const matchup = (ours?.matchups || []).find((m) => m.opponentId === profile.id);
  const theirMatchup = (profile.matchups || []).find((m) => m.opponentId === state.ourTeamId);

  const fl = profile.fearless || {};
  const head = el("div", { class: "scout-head" },
    el("div", { class: "scout-title" },
      el("span", { class: "eyebrow" }, isUs ? "Self-scouting report" : "Opponent scouting report"),
      el("h1", {}, profile.name),
      el("div", { class: "meta" },
        chip(`${num(profile.games)} games`),
        chip(`${num(profile.series)} series`),
        chip(profile.events?.slice(0, 3).join(" · ") || "—"),
        chip(`${profile.patches?.at(-1) ? `patch ${profile.patches.at(-1)}` : ""}`),
        chip(`${profile.firstGame} → ${profile.lastGame}`),
      ),
    ),
    el("div", { class: "scout-stats" },
      stat("Elo", Math.round(profile.elo || 0)),
      stat("Record", `${profile.wins}-${profile.games - profile.wins}`),
      stat("Win rate", pct(profile.winRate)),
      stat("Game 3+ WR", fl.gamesLate ? pct(fl.winRateLate) : "—"),
    ),
  );

  const actions = el("div", { style: "display:flex;gap:8px;flex-wrap:wrap" },
    el("button", { class: "btn primary", onclick: () => onOpenDraft(profile.id) }, "Draft against ", el("strong", {}, profile.name)),
    el("button", { class: "btn ghost", onclick: () => document.querySelector('[data-view="report"]').click() }, "Open brief"),
  );

  const insights = el("div", { class: "insights" },
    (profile.insights || []).slice(0, 6).map((ins) => el("div", { class: "insight" },
      el("span", { class: "kind" }, ins.kind),
      el("span", { class: "h" }, ins.headline),
      el("span", { class: "d" }, ins.detail),
      el("span", { class: "e" }, ins.evidence),
    )),
  );

  const picksPanel = panel("Pick tendencies",
    `${profile.totals?.picks || 0} picks observed`,
    barList((profile.picks || []).slice(0, 11).map((p) => ({
      label: p.champ, value: p.n, title: `${p.champ} — ${p.n} picks, ${pct(p.winRate)} WR, value ${p.value >= 0 ? "+" : ""}${p.value?.toFixed(2)}`,
    })), { valueLabel: (r) => {
      const row = profile.picks.find((p) => p.champ === r.label);
      return `${r.value}× · ${pct(row?.winRate)}`;
    } }),
    el("p", { class: "sub", style: "margin:10px 0 0" }, "Bar length = picks. Value is the champion's league-wide draft strength from our model."),
  );

  const bansPanel = panel("Ban priorities",
    `${profile.totals?.bans || 0} bans observed`,
    barList((profile.bans || []).slice(0, 11).map((b) => ({
      label: b.champ, value: b.n, title: `${b.champ} — ${b.n} bans, ${pct(b.firstPhaseShare)} in the first phase`,
    })), { tone: "ban", valueLabel: (r) => {
      const row = profile.bans.find((b) => b.champ === r.label);
      return `${r.value}× · ${pct(row?.firstPhaseShare)} 1st`;
    } }),
    el("p", { class: "sub", style: "margin:10px 0 0" }, "“1st” is the share of those bans spent in the first ban phase (sequence 1-6)."),
  );

  const chartPanel = panel("Fearless profile", "win rate by game · pick value by phase",
    el("div", { class: "chart-wrap", html: gameSplitChart(profile) }),
    el("div", { class: "legend" },
      el("span", { html: '<i style="background:linear-gradient(90deg,#58d3ff,#2e6bff)"></i>Win rate by game' }),
      el("span", {}, `Game 3+ sample: ${fl.gamesLate || 0} games · ${fl.seriesWithMultipleGames || 0} multi-game series`),
    ),
    fl.valueErosion != null ? el("div", { style: "margin-top:14px", html: valueErosionChart(profile) }) : null,
    el("p", { class: "sub", style: "margin:8px 0 0" },
      fl.valueErosion == null ? "" :
      `Mean picked-champion value (logit scale): ${fl.avgPickValueEarly >= 0 ? "+" : ""}${fl.avgPickValueEarly?.toFixed(3)} in Games 1-2, ${fl.avgPickValueLate >= 0 ? "+" : ""}${fl.avgPickValueLate?.toFixed(3)} in Game 3+. The Fearless pool removes their strongest options first, so a negative delta means their late-game picks are weaker on average.`),
  );

  const h2h = matchup || theirMatchup ? h2hPanel(matchup, theirMatchup, profile, state) : null;

  const sample = el("div", { class: "panel" },
    el("div", { class: "panel-body", style: "display:flex;gap:26px;flex-wrap:wrap;align-items:center;justify-content:space-between" },
      el("div", {},
        el("h3", {}, "Evidence you can cite"),
        el("p", { class: "sub", style: "margin:4px 0 0" },
          `${num(profile.games)} games and ${num(profile.series)} series from ${profile.events?.join(", ") || "GRID"}. ` +
          `Win-rate columns show Wilson 95% lower bounds where samples are small (${pct(profile.winRateWilsonLow)} overall).`),
      ),
      el("div", { style: "display:flex;gap:8px" }, actions),
    ),
  );

  main.append(head, sample, insights, el("div", { class: "cols-2" }, picksPanel, bansPanel), chartPanel, h2h);

  function stat(k, v) {
    return el("div", { class: "stat" }, el("span", { class: "v num" }, v), el("span", { class: "k" }, k));
  }
}

function panel(title, meta, ...body) {
  return el("div", { class: "panel" },
    el("div", { class: "panel-head" }, el("h2", {}, title), meta ? el("span", { class: "sub" }, meta) : null),
    el("div", { class: "panel-body" }, ...body),
  );
}

function h2hPanel(matchup, theirMatchup, profile, state) {
  const rows = [];
  if (matchup) {
    rows.push(el("div", { class: "kv" }, el("span", { class: "k" }, "Cloud9 Kia vs them"),
      el("span", { class: "v" }, `${matchup.wins}-${matchup.games - matchup.wins} in ${matchup.games} games (${matchup.series} series)`)));
  }
  const picksVs = matchup?.ourPicks || theirMatchup?.theirBans;
  const bansVs = matchup?.ourBans || [];
  return el("div", { class: "panel" },
    el("div", { class: "panel-head" }, el("h2", {}, "Head-to-head with Cloud9 Kia"),
      el("span", { class: "sub" }, "direct sample only")),
    el("div", { class: "panel-body" },
      rows.length ? rows : el("p", { class: "sub" }, "No direct games in the dataset — use the pool-wide tendencies above."),
      picksVs?.length ? el("div", { style: "margin-top:12px;display:grid;grid-template-columns:1fr 1fr;gap:16px" },
        el("div", {},
          el("h3", { style: "margin-bottom:8px" }, "Champions in those games"),
          barList(picksVs.slice(0, 6).map(([c, n]) => ({ label: c, value: n })), { valueLabel: (r) => `${r.value}×` }),
        ),
        bansVs.length ? el("div", {},
          el("h3", { style: "margin-bottom:8px" }, "Our bans against them"),
          barList(bansVs.slice(0, 6).map(([c, n]) => ({ label: c, value: n })), { tone: "ban", valueLabel: (r) => `${r.value}×` }),
        ) : null,
      ) : null,
    ),
  );
}
