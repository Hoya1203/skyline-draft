// Draft room: a full Fearless series board with opponent autopilot and live win odds.
import { loadProfile } from "../api.js";
import { Series, autopilotChoice, draftMetrics, recommend, seriesUsed } from "../engine.js";
import { chip, clear, el, initials, pct, signed, toast } from "../ui.js";

export async function renderDraft(root, state, { onChange, goScout }) {
  if (!state.series) state.series = new Series(5);
  const opponentId = state.draftOpponentId || state.selectedTeamId;
  state.draftOpponentId = opponentId;
  const [oppProfile, ourProfile] = await Promise.all([loadProfile(opponentId), loadProfile(state.ourTeamId)]);
  state.profiles[opponentId] = oppProfile;
  state.profiles[state.ourTeamId] = ourProfile;
  state.draftUi = state.draftUi || { query: "", filter: "available" };

  const shell = el("div");
  root.replaceChildren(shell);
  paint();

  function currentSide() { return state.series.current.step?.side; }
  function isOurTurn() { return currentSide() === state.ourSide; }

  function paint() {
    const series = state.series;
    const engine = series.current;
    const used = seriesUsed(series);
    const oppSide = state.ourSide === "blue" ? "red" : "blue";
    const metrics = draftMetrics({
      engine, ourSide: state.ourSide, ourProfile, oppProfile, champions: state.champions,
      ourElo: ourProfile.elo || 1500, oppElo: oppProfile.elo || 1500, model: state.model,
    });
    const recs = recommend({
      engine, ourSide: state.ourSide, ourProfile, oppProfile, champions: state.champions,
      gameNumber: series.gameIndex + 1, limit: 4,
    });
    const recSet = new Set([...(recs.bans || []), ...(recs.picks || [])].map((r) => r.champ));

    const head = el("div", { class: "draft-head" },
      el("div", {},
        el("span", { class: "eyebrow" }, "Fearless draft room · best of 5"),
        el("h1", { style: "font-size:26px" }, "Cloud9 Kia ", el("span", { style: "color:var(--muted);font-size:16px" }, "vs"), ` ${oppProfile.name}`),
      ),
      el("div", { style: "display:flex;gap:10px;align-items:center;flex-wrap:wrap" },
        el("div", { class: "series-strip" }, series.games.map((g, i) => {
          const done = g.actions.length === 20;
          return el("button", {
            class: `gtab ${i === series.gameIndex ? "is-active" : ""}`,
            onclick: () => { series.gameIndex = i; series.games[i] = series.games[i]; onChange(); },
            title: done ? `Game ${i + 1} complete` : `${g.actions.length}/20 actions`,
          },
            el("span", { class: "lbl" }, `Game ${i + 1}`),
            el("span", {}, `${g.actions.length}/20`),
            i > 0 ? el("span", { class: "used" }, `${poolUsedBefore(series, i)} used`) : null,
          );
        })),
        el("div", { class: "chip", style: "gap:4px" },
          "We are",
          el("button", { class: `filter ${state.ourSide === "blue" ? "is-active" : ""}`, onclick: () => { state.ourSide = "blue"; state.series = new Series(5); onChange(); } }, "Blue"),
          el("button", { class: `filter ${state.ourSide === "red" ? "is-active" : ""}`, onclick: () => { state.ourSide = "red"; state.series = new Series(5); onChange(); } }, "Red"),
        ),
        el("button", { class: "btn ghost", onclick: goScout }, "Change opponent"),
      ),
    );

    const board = el("div", { class: "panel board" },
      el("div", { class: "board-sides" },
        sideColumn("blue", ourProfile, oppProfile, engine, recSet),
        sideColumn("red", ourProfile, oppProfile, engine, recSet),
      ),
      turnBar(engine, recs),
    );

    const pool = poolPanel(engine, used, recSet, used.length > 0);

    const left = el("div", { style: "display:flex;flex-direction:column;gap:14px" }, board, pool);
    const right = el("div", { class: "side-panel" },
      probabilityPanel(metrics, ourProfile, oppProfile),
      recommendationPanel(engine, recs, isOurTurn()),
      samplePanel(ourProfile, oppProfile, series),
    );
    shell.replaceChildren(head, el("div", { class: "draft-wrap" }, left, right));
    restoreFocus();
  }

  let pendingInput = null;

  function sideColumn(side, usProfile, themProfile, engine, recSet) {
    const profile = side === state.ourSide ? usProfile : themProfile;
    const isTurn = engine.step?.side === side;
    const bans = engine.bans(side);
    const picks = engine.picks(side);
    const pickSeqs = [7, 8, 9, 10, 11, 12, 17, 18, 19, 20].filter((s) => {
      const order = { blue: [7, 10, 11, 18, 19], red: [8, 9, 12, 17, 20] }[side];
      return order.includes(s);
    });
    const seqList = { blue: [7, 10, 11, 18, 19], red: [8, 9, 12, 17, 20] }[side];
    const banSeqs = { blue: [1, 3, 5, 14, 16], red: [2, 4, 6, 13, 15] }[side];
    return el("div", { class: `side-col ${isTurn ? "is-turn" : ""}` },
      el("div", { class: "side-head" },
        el("div", { class: "who" }, el("span", { class: "avatar" }, initials(profile.name)), profile.name),
        el("span", { class: "side-tag" }, `${side} side${side === state.ourSide ? " · you" : ""}`),
      ),
      el("div", { class: "ban-strip" },
        banSeqs.map((seq, i) => {
          const champ = bans[i];
          const active = engine.step?.kind === "ban" && engine.step.seq === seq;
          return el("div", { class: `ban-slot ${champ ? "filled" : ""} ${active ? "active" : ""}`, title: `Ban ${seq}` },
            el("span", { style: "font-size:10.5px;text-align:center;padding:0 4px" }, champ || (active ? "ban now" : "—")));
        }),
      ),
      el("div", { class: "picks" },
        seqList.map((seq, i) => {
          const champ = picks[i];
          const active = engine.step?.kind === "pick" && engine.step.seq === seq;
          return el("div", { class: `pick-slot ${champ ? "filled" : ""} ${active ? "active" : ""}` },
            el("span", { class: "seq" }, seq),
            el("span", { class: "nm" }, champ || "—"),
          );
        }),
      ),
    );
  }

  function turnBar(engine, recs) {
    if (engine.isComplete) {
      const winnerNote = "Draft complete — check the odds, then start the next game.";
      return el("div", { class: "turnbar" },
        el("div", { class: "now" }, el("span", { class: "pulse" }), winnerNote),
        el("div", { style: "display:flex;gap:8px" },
          el("button", { class: "btn", onclick: () => { state.series.resetGame(); onChange(); } }, "Reset game"),
          el("button", { class: "btn primary", onclick: () => {
            if (state.series.nextGame()) { onChange(); toast(`Game ${state.series.gameIndex + 1} — pool keeps ${seriesUsed(state.series).length} champions out`); }
            else toast("Series is already at Game 5");
          } }, "Start next game"),
        ),
      );
    }
    const step = engine.step;
    const mine = step.side === state.ourSide;
    const actionWord = step.kind === "pick" ? "pick" : "ban";
    return el("div", { class: "turnbar" },
      el("div", { class: "now" },
        el("span", { class: "pulse" }),
        el("span", {}, mine ? `Your ${actionWord}` : `Their ${actionWord}`),
        el("span", { class: "sub" }, `step ${step.seq}/20 · ${step.side} side`),
      ),
      el("div", { style: "display:flex;gap:8px;align-items:center" },
        el("label", { class: "chip", style: "cursor:pointer" },
          el("input", {
            type: "checkbox", checked: state.autopilot !== false, style: "margin-right:6px",
            onchange: (e) => { state.autopilot = e.target.checked; },
          }),
          "Their autopilot",
        ),
        el("button", { class: "btn ghost", onclick: () => simulateOne(), disabled: mine ? "" : null, title: "Let the opponent pick from their own tendencies" }, "Play their move"),
        el("button", { class: "btn ghost", onclick: () => autoDraftGame(), title: "Fill the rest of this game from both teams' tendencies" }, "Auto-draft game"),
        el("button", { class: "btn ghost", onclick: () => { if (engine.undo()) onChange(); } }, "Undo"),
      ),
    );
  }

  function poolPanel(engine, used, recSet, hasUsed) {
    const wrap = el("div", { class: "panel" });
    const q = state.draftUi.query;
    const filter = state.draftUi.filter;
    const all = Object.keys(state.champions);
    const availableCount = all.filter((c) => engine.isAvailable(c)).length;
    const searchInput = el("input", {
      type: "search", placeholder: "Search champion…", value: q, "aria-label": "Search champion", style: "max-width:240px",
      oninput: (e) => { state.draftUi.query = e.target.value; pendingInput = e.target; paint(); },
    });
    const tiles = all
      .filter((c) => !q || c.toLowerCase().includes(q.toLowerCase()))
      .filter((c) => (filter === "available" ? engine.isAvailable(c) : filter === "used" ? used.includes(c) : true))
      .sort((a, b) => {
        const rec = (recSet.has(b) ? 1 : 0) - (recSet.has(a) ? 1 : 0);
        if (rec) return rec;
        const pres = (state.champions[b].presence || 0) - (state.champions[a].presence || 0);
        if (pres) return pres;
        return a.localeCompare(b);
      })
      .map((c) => {
        const meta = state.champions[c];
        const usedEarlier = used.includes(c);
        const taken = !engine.isAvailable(c);
        return el("button", {
          class: `champ ${usedEarlier ? "is-used" : ""} ${taken ? "is-banned" : ""} ${recSet.has(c) ? "is-rec" : ""}`,
          disabled: taken ? true : null,
          title: `${c} — ${meta.picks} picks, ${pct(meta.winRate)} WR, ${meta.bans} bans, value ${signed(meta.value)}${usedEarlier ? " · used earlier in the series (Fearless)" : ""}`,
          onclick: () => play(c),
        },
          el("span", { class: "cn" }, c),
          el("span", { class: "cs" }, `${meta.presence ? pct(meta.presence) : "0%"} pres`),
        );
      });
    wrap.append(
      el("div", { class: "panel-body" },
        el("div", { class: "pool-head" },
          el("h2", {}, "Champion pool "),
          el("span", { class: "sub" }, `${availableCount} available`),
          searchInput,
          el("div", { class: "filters" },
            ["available", "used", "all"].map((f) => el("button", {
              class: `filter ${filter === f ? "is-active" : ""}`,
              onclick: () => { state.draftUi.filter = f; paint(); },
            }, f === "available" ? "Available" : f === "used" ? "Used in series" : "All")),
          ),
        ),
        el("div", { class: "pool" }, tiles.length ? tiles : el("p", { class: "sub" }, "No champion matches that search.")),
      ),
    );
    return wrap;
  }

  function probabilityPanel(metrics, usProfile, themProfile) {
    const us = Math.round(metrics.matchProb * 100);
    return el("div", { class: "panel" },
      el("div", { class: "panel-head" }, el("h2", {}, "Live win odds"), chip("draft + team strength")),
      el("div", { class: "panel-body prob" },
        el("div", { class: "prob-head" },
          el("div", {},
            el("div", { class: "eyebrow" }, "Cloud9 Kia match win"),
            el("div", { class: "prob-value", id: "match-prob" }, `${us}%`),
          ),
          el("div", { style: "text-align:right" },
            el("div", { class: "sub" }, "their odds"),
            el("div", { class: "num", style: "font-size:18px" }, `${100 - us}%`),
          ),
        ),
        el("div", { class: "prob-bar", role: "img", "aria-label": `Cloud9 ${us}% / ${themProfile.name} ${100 - us}%` },
          el("span", { class: "us", style: `width:${us}%` }),
          el("span", { class: "them", style: `width:${100 - us}%` }),
        ),
        el("div", { style: "margin-top:6px" },
          kv("Draft edge", signed(metrics.quality)),
          kv("Comfort edge (per pick)", signed(metrics.comfortPerPick)),
          kv("Equal-strength draft odds", pct(metrics.draftProb)),
          kv("Elo", `${Math.round(usProfile.elo || 0)} vs ${Math.round(themProfile.elo || 0)}`),
        ),
        el("p", { class: "sub", style: "margin:8px 0 0" }, "Draft edge is the summed champion value of your five picks minus theirs. Odds come from the match model in Method."),
      ),
    );
  }

  function recommendationPanel(engine, recs, mine) {
    const body = el("div", { class: "panel-body rec" });
    if (recs.reason === "draft-complete") {
      body.append(el("p", { class: "rec-empty" }, "Both drafts are complete."));
    } else if (mine) {
      body.append(el("span", { class: "eyebrow" }, recs.reason === "ban" ? "Ban targets" : "Recommended picks"));
      for (const r of (recs.bans.length ? recs.bans : recs.picks)) {
        body.append(el("button", { class: "rec-card", onclick: () => play(r.champ) },
          el("span", { class: "rc-top" }, el("span", { class: "rc-name" }, r.champ), el("span", { class: "rc-score" }, r.score.toFixed(2))),
          el("span", { class: "rc-why" }, r.why),
          el("span", { class: "rc-ev" }, r.evidence),
        ));
      }
      body.append(el("p", { class: "sub", style: "margin:6px 0 0" }, "Click a card to lock it in. Every suggestion shows the sample behind it."));
    } else {
      body.append(el("span", { class: "eyebrow" }, "Their likely move"));
      for (const r of recs.preview || []) {
        body.append(el("div", { class: "rec-card", style: "cursor:default" },
          el("span", { class: "rc-top" }, el("span", { class: "rc-name" }, r.champ), el("span", { class: "rc-score" }, `${Math.round(r.score * 100)}% of pool`)),
        ));
      }
      body.append(el("button", { class: "btn", style: "margin-top:6px", onclick: () => simulateOne() }, "Play their move"));
    }
    return el("div", { class: "panel" }, el("div", { class: "panel-head" }, el("h2", {}, mine ? "Recommendations" : "Opponent read")), body);
  }

  function samplePanel(us, them, series) {
    const fl = them.fearless || {};
    return el("div", { class: "panel" },
      el("div", { class: "panel-head" }, el("h2", {}, "Series context"), chip(`Game ${series.gameIndex + 1}`)),
      el("div", { class: "panel-body" },
        kv("Their Game 3+ WR", fl.gamesLate ? `${pct(fl.winRateLate)} (${fl.gamesLate}g)` : "—"),
        kv("Their unique champs / series", fl.avgUniquePicksPerSeries ?? "—"),
        kv("Champions already used", `${seriesUsed(series).length} (Fearless pool)`),
        kv("Sample", `${them.games}g · ${them.series} series`),
      ),
    );
  }

  function kv(k, v) {
    return el("div", { class: "kv" }, el("span", { class: "k" }, k), el("span", { class: "v" }, v));
  }

  function play(champ) {
    const engine = state.series.current;
    const res = engine.apply(champ);
    if (!res.ok) { toast(res.reason === "unavailable" ? `${champ} is locked by the Fearless pool` : "Cannot play that now"); return; }
    onChange();
    maybeAutopilot();
  }

  function simulateOne() {
    const engine = state.series.current;
    const step = engine.step;
    if (!step) return;
    const profile = step.side === state.ourSide ? ourProfile : oppProfile;
    const champ = autopilotChoice(
      { ...profile, championMeta: state.champions }, engine, step.side,
      { gameNumber: state.series.gameIndex + 1, rng: seededRng(state.series.gameIndex + step.seq * 7) },
    );
    if (champ) {
      engine.apply(champ);
      onChange();
      maybeAutopilot();
    }
  }

  function autoDraftGame() {
    const engine = state.series.current;
    let guard = 0;
    while (engine.step && guard < 40) {
      guard += 1;
      const step = engine.step;
      const profile = step.side === state.ourSide ? ourProfile : oppProfile;
      const champ = autopilotChoice(
        { ...profile, championMeta: state.champions }, engine, step.side,
        { gameNumber: state.series.gameIndex + 1, rng: seededRng(state.series.gameIndex * 31 + step.seq * 7 + 3) },
      );
      if (!champ) break;
      engine.apply(champ);
    }
    onChange();
  }

  function maybeAutopilot() {
    const engine = state.series.current;
    if (!engine.step || engine.step.side === state.ourSide) return;
    if (state.autopilot === false) return;
    setTimeout(() => {
      if (state.series.current.step && state.series.current.step.side !== state.ourSide) simulateOne();
    }, 420);
  }

  function restoreFocus() {
    if (!pendingInput) return;
    const inputs = shell.querySelectorAll('input[type="search"]');
    const target = inputs[0];
    if (target) {
      target.value = state.draftUi.query;
      target.focus();
      target.setSelectionRange(target.value.length, target.value.length);
    }
    pendingInput = null;
  }
}

function poolUsedBefore(series, index) {
  const champs = new Set();
  for (let i = 0; i < index; i += 1) for (const c of series.games[i].allPicks()) champs.add(c);
  return champs.size;
}

function seededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
