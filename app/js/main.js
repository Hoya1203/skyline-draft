// App shell: data load, state, routing, view mounting.
import { loadChampions, loadMeta, loadModel, loadProfile, loadTeams } from "./api.js";
import { renderScout } from "./views/scout.js";
import { renderDraft } from "./views/draft.js";
import { renderReport } from "./views/report.js";
import { renderMethod } from "./views/method.js";
import { num, toast } from "./ui.js";

export const state = {
  meta: null, teams: [], champions: null, model: null,
  profiles: {},
  ourTeamId: null,
  selectedTeamId: null,
  draftOpponentId: null,
  series: null,
  ourSide: "blue",
  view: "scout",
};

const views = {
  scout: document.getElementById("view-scout"),
  draft: document.getElementById("view-draft"),
  report: document.getElementById("view-report"),
  method: document.getElementById("view-method"),
};

async function boot() {
  const [meta, teams, champions, model] = await Promise.all([loadMeta(), loadTeams(), loadChampions(), loadModel()]);
  Object.assign(state, { meta, teams, champions, model });

  const c9 = teams.find((t) => /cloud9 kia/i.test(t.name)) || teams[0];
  state.ourTeamId = c9.id;
  const c9Profile = await loadProfile(c9.id);
  state.profiles[c9.id] = c9Profile;
  state.selectedTeamId = c9Profile.matchups?.[0]?.opponentId || teams.find((t) => t.id !== c9.id)?.id;
  state.draftOpponentId = state.selectedTeamId;

  document.getElementById("dataset-text").textContent =
    `${num(meta.games)} drafts · ${num(meta.series)} series · ${num(teams.length)} teams`;
  document.getElementById("dataset-chip").title =
    `GRID 2025-26 ${meta.dataWindow.first} → ${meta.dataWindow.last} · patches ${meta.patches.length}`;

  bindTabs();
  const initial = (location.hash || "#scout").slice(1);
  go(views[initial] ? initial : "scout");
}

function bindTabs() {
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => go(tab.dataset.view));
  });
  document.querySelectorAll("[data-goto]").forEach((a) => {
    a.addEventListener("click", (e) => { e.preventDefault(); go(a.dataset.goto); });
  });
  window.addEventListener("hashchange", () => {
    const v = (location.hash || "#scout").slice(1);
    if (views[v] && v !== state.view) go(v);
  });
}

function setActiveTab(view) {
  document.querySelectorAll(".tab").forEach((tab) => {
    const on = tab.dataset.view === view;
    tab.classList.toggle("is-active", on);
    if (on) tab.setAttribute("aria-current", "page"); else tab.removeAttribute("aria-current");
  });
  Object.entries(views).forEach(([name, node]) => node.classList.toggle("is-active", name === view));
}

async function go(view) {
  state.view = view;
  setActiveTab(view);
  if (location.hash !== `#${view}`) history.replaceState(null, "", `#${view}`);
  window.scrollTo({ top: 0 });
  await mount(view);
}

async function mount(view) {
  if (view === "scout") {
    await renderScout(views.scout, state, {
      onSelectTeam: async (id) => {
        state.selectedTeamId = id;
        await mount("scout");
      },
      onOpenDraft: async (id) => {
        state.draftOpponentId = id;
        state.series = null;
        await go("draft");
      },
    });
  } else if (view === "draft") {
    await renderDraft(views.draft, state, {
      onChange: () => mount("draft"),
      goScout: () => go("scout"),
    });
  } else if (view === "report") {
    await renderReport(views.report, state, {
      goScout: () => go("scout"),
    });
  } else if (view === "method") {
    renderMethod(views.method, state);
  }
}

// exposed for the browser test harness
window.__skyline = { state, go, mount };

boot().catch((err) => {
  console.error(err);
  document.getElementById("main").innerHTML =
    `<div style="padding:40px;max-width:640px;margin:0 auto"><h1>Data not loaded</h1>
     <p class="sub">${err.message}</p>
     <p class="sub">Serve the app over HTTP (for example <code>python3 -m http.server</code> in the app folder) — the JSON data cannot be fetched from file://.</p></div>`;
  toast("Data failed to load");
});
