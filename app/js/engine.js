// Fearless Draft engine, opponent autopilot and draft recommendations.
// Pure functions only — no DOM — so the same code runs in the browser tests.

/** The 2025-26 pro draft order (verified against 1,718 complete GRID drafts). */
export const DRAFT_ORDER = [
  { seq: 1, kind: "ban", side: "blue" }, { seq: 2, kind: "ban", side: "red" },
  { seq: 3, kind: "ban", side: "blue" }, { seq: 4, kind: "ban", side: "red" },
  { seq: 5, kind: "ban", side: "blue" }, { seq: 6, kind: "ban", side: "red" },
  { seq: 7, kind: "pick", side: "blue" },
  { seq: 8, kind: "pick", side: "red" }, { seq: 9, kind: "pick", side: "red" },
  { seq: 10, kind: "pick", side: "blue" }, { seq: 11, kind: "pick", side: "blue" },
  { seq: 12, kind: "pick", side: "red" },
  { seq: 13, kind: "ban", side: "red" }, { seq: 14, kind: "ban", side: "blue" },
  { seq: 15, kind: "ban", side: "red" }, { seq: 16, kind: "ban", side: "blue" },
  { seq: 17, kind: "pick", side: "red" },
  { seq: 18, kind: "pick", side: "blue" }, { seq: 19, kind: "pick", side: "blue" },
  { seq: 20, kind: "pick", side: "red" },
];

export const BAN_PHASE_ONE = 6;   // sequence 1-6
export const PICK_SEQS = [7, 8, 9, 10, 11, 12, 17, 18, 19, 20];

export class DraftEngine {
  /**
   * @param {{priorPicks?: string[]}} opts priorPicks: champions already picked
   *   earlier in the series — Fearless rules make them unavailable.
   */
  constructor({ priorPicks = [] } = {}) {
    this.priorPicks = [...priorPicks];
    this.actions = []; // [{seq, kind, side, champ}]
  }

  get step() {
    return this.actions.length < DRAFT_ORDER.length ? DRAFT_ORDER[this.actions.length] : null;
  }

  get isComplete() { return this.actions.length >= DRAFT_ORDER.length; }

  /** Champions that cannot be used in this game. */
  unavailable() {
    const set = new Set(this.priorPicks);
    for (const a of this.actions) set.add(a.champ);
    return set;
  }

  isAvailable(champ) { return !this.unavailable().has(champ); }

  apply(champ) {
    if (this.isComplete) return { ok: false, reason: "draft-complete" };
    if (!champ) return { ok: false, reason: "no-champion" };
    if (!this.isAvailable(champ)) return { ok: false, reason: "unavailable" };
    const step = this.step;
    this.actions.push({ seq: step.seq, kind: step.kind, side: step.side, champ });
    return { ok: true, step };
  }

  undo() { return this.actions.pop() || null; }

  picks(side) { return this.actions.filter((a) => a.kind === "pick" && a.side === side).map((a) => a.champ); }
  bans(side) { return this.actions.filter((a) => a.kind === "ban" && a.side === side).map((a) => a.champ); }
  allPicks() { return this.actions.filter((a) => a.kind === "pick").map((a) => a.champ); }
}

export class Series {
  constructor(gameCount = 5) {
    this.games = [];
    this.gameIndex = 0;
    for (let i = 0; i < gameCount; i += 1) this.games.push(this._fresh());
    this.gameCount = gameCount;
  }

  _fresh() { return new DraftEngine({ priorPicks: this.usedSoFar() }); }

  usedSoFar() {
    const used = new Set();
    for (let i = 0; i < this.gameIndex; i += 1) {
      for (const c of this.games[i].allPicks()) used.add(c);
    }
    return [...used];
  }

  get current() { return this.games[this.gameIndex]; }

  nextGame() {
    if (this.gameIndex + 1 >= this.gameCount) return false;
    this.gameIndex += 1;
    this.games[this.gameIndex] = this._fresh();
    return true;
  }

  resetGame() {
    this.games[this.gameIndex] = this._fresh();
  }

  resetSeries() {
    this.gameIndex = 0;
    this.games = Array.from({ length: this.gameCount }, () => new DraftEngine({ priorPicks: [] }));
  }
}

// ------------------------------------------------------------------ helpers
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const norm = (s) => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

export function findChampion(champions, name) {
  if (!champions) return null;
  if (champions[name]) return name;
  const target = norm(name);
  for (const key of Object.keys(champions)) if (norm(key) === target) return key;
  return null;
}

/** Empirical pick rate of a champion for a team in a given game phase. */
export function teamChampionWeight(profile, champ, gameNumber = 1) {
  if (!profile) return 0.5;
  const row = (profile.picks || []).find((p) => p.champ === champ);
  if (!row) return 0.004;
  const phase = gameNumber <= 2 ? row.g12 : row.g3;
  const phaseTotal = gameNumber <= 2
    ? (profile.picks || []).reduce((s, p) => s + p.g12, 0)
    : (profile.picks || []).reduce((s, p) => s + p.g3, 0);
  const rate = phaseTotal ? phase / phaseTotal : row.share;
  // blend the phase rate with the overall rate so thin samples stay sane
  return 0.65 * rate + 0.35 * row.share;
}

export function teamBanWeight(profile, champ) {
  if (!profile) return 0.01;
  const row = (profile.bans || []).find((b) => b.champ === champ);
  return row ? row.share : 0.002;
}

/**
 * Pick the champion the opponent is most likely to take/ban next.
 * Deterministic when a seeded rng is supplied.
 */
export function autopilotChoice(profile, engine, side, { gameNumber = 1, rng = Math.random, champions = null } = {}) {
  const step = engine.step;
  if (!step) return null;
  const available = Object.keys(champions || profile?.championMeta || {});
  const pool = available.filter((c) => engine.isAvailable(c));
  if (!pool.length) return null;
  const scored = pool.map((champ) => {
    const value = Math.max(0, (champions || profile?.championMeta || {})[champ]?.value || 0);
    const w = step.kind === "pick"
      ? teamChampionWeight(profile, champ, gameNumber) * 10
        + 0.06 * value
        + 0.05 * Math.max(0, comfortFor(profile, champ))
      : teamBanWeight(profile, champ) * 10 + 0.02 * value;
    return { champ, w };
  }).sort((a, b) => b.w - a.w || a.champ.localeCompare(b.champ));
  // weighted sample among the top 12 candidates, biased to the strongest
  const top = scored.slice(0, 12);
  const total = top.reduce((s, x) => s + x.w, 0);
  if (!total) return top[0].champ;
  let r = rng() * total;
  for (const cand of top) {
    r -= cand.w;
    if (r <= 0) return cand.champ;
  }
  return top[top.length - 1].champ;
}

function champWinRate(profile, champ) {
  const row = (profile?.picks || []).find((p) => p.champ === champ);
  return row && row.n >= 3 ? row.winRate : 0.5;
}

// ------------------------------------------------------------- comfort model
const logit = (p) => Math.log(Math.min(Math.max(p, 1e-6), 1 - 1e-6) / (1 - Math.min(Math.max(p, 1e-6), 1 - 1e-6)));

/** Team-champion comfort, identical formula to pipeline/model.py (prior = 4). */
export function comfortFor(profile, champ) {
  if (!profile) return 0;
  const totals = profile.totals || { picks: 0, pickWins: 0 };
  if (!totals.picks) return 0;
  const base = (totals.pickWins + 4) / (totals.picks + 8);
  const row = (profile.picks || []).find((p) => p.champ === champ);
  if (!row) return 0;
  const shrunk = (row.wins + 4 * base) / (row.n + 4);
  return logit(shrunk) - logit(base);
}

export function draftMetrics({ engine, ourSide, ourProfile, oppProfile, champions, ourElo, oppElo, model }) {
  const ourPicks = engine.picks(ourSide);
  const theirPicks = engine.picks(ourSide === "blue" ? "red" : "blue");
  const quality = (list, sign) => sign * list.reduce((s, c) => s + ((champions[c]?.value) || 0), 0);
  const q = quality(ourPicks, 1) + quality(theirPicks, -1);
  const ourComfort = ourPicks.reduce((s, c) => s + comfortFor(ourProfile, c), 0);
  const theirComfort = theirPicks.reduce((s, c) => s + comfortFor(oppProfile, c), 0);
  const comfort = ourComfort - theirComfort;
  const draftProb = predictDraft(q, comfort, model);
  const matchProb = predictMatch(ourElo, oppElo, q, comfort, model);
  const picks = Math.max(ourPicks.length, 1);
  return {
    quality: round(q, 4),
    comfort: round(comfort, 4),
    comfortPerPick: round(comfort / picks, 4),
    ourComfort: round(ourComfort, 3),
    theirComfort: round(theirComfort, 3),
    draftProb: round(draftProb, 4),
    matchProb: round(matchProb, 4),
    ourPicks, theirPicks,
  };
}

const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

export function predictDraft(quality, comfort, model) {
  const w = model.draftModel.weights; // [intercept, quality, comfort]
  const z = w[0] + w[1] * quality + w[2] * comfort;
  return 1 / (1 + Math.exp(-z));
}

export function predictMatch(ourElo, oppElo, quality, comfort, model) {
  const m = model.matchModel;
  const feats = [(ourElo - oppElo) / 100, quality, comfort];
  let z = m.weights[0];
  for (let i = 0; i < feats.length; i += 1) {
    z += m.weights[i + 1] * ((feats[i] - m.mean[i]) / m.std[i]);
  }
  return 1 / (1 + Math.exp(-z / (m.temperature || 1)));
}

// --------------------------------------------------------- recommendations
/**
 * Rank the bans/picks the tool suggests for the current step.
 * Every suggestion carries the sample behind it.
 */
export function recommend({ engine, ourSide, ourProfile, oppProfile, champions, gameNumber = 1, limit = 4 }) {
  const step = engine.step;
  if (!step) return { bans: [], picks: [], reason: "draft-complete" };
  const available = Object.keys(champions).filter((c) => engine.isAvailable(c));
  const phaseGames = gameNumber <= 2
    ? (oppProfile?.fearless?.gamesEarly || oppProfile?.games || 1)
    : (oppProfile?.fearless?.gamesLate || 1);
  const phaseLabel = gameNumber <= 2 ? "Games 1-2" : "Game 3+";

  if (step.side === ourSide && step.kind === "pick") {
    const rows = available.map((champ) => {
      const value = champions[champ]?.value || 0;
      const comfort = comfortFor(ourProfile, champ);
      const row = (ourProfile?.picks || []).find((p) => p.champ === champ);
      const score = value + 0.55 * comfort + 0.1 * (row ? row.winRate - 0.5 : 0);
      return { champ, score, value, comfort, row };
    }).sort((a, b) => b.score - a.score);
    return {
      bans: [],
      picks: rows.slice(0, limit).map((r) => ({
        champ: r.champ,
        score: round(r.score, 3),
        why: r.row && r.row.n >= 3
          ? `We are ${r.row.wins}-${r.row.n - r.row.wins} on it (${Math.round(r.row.winRate * 100)}% WR) · value ${fmtSigned(r.value)}`
          : `Best value left (${fmtSigned(r.value)}) · no reps on it yet`,
        evidence: r.row ? `${r.row.n} of our picks` : "league-wide sample",
      })),
      reason: "pick",
    };
  }

  if (step.side === ourSide) {
    const rows = available.map((champ) => {
      const their = (oppProfile?.picks || []).find((p) => p.champ === champ);
      const rate = teamChampionWeight(oppProfile, champ, gameNumber);
      const comfort = comfortFor(oppProfile, champ);
      const score = rate * 2.2 + 0.8 * comfort + 0.25 * (champions[champ]?.value || 0);
      return { champ, score, their, rate };
    }).sort((a, b) => b.score - a.score);
    return {
      bans: rows.slice(0, limit).map((r) => {
        const phasePicks = r.their ? (gameNumber <= 2 ? r.their.g12 : r.their.g3) : 0;
        const gamesShare = phaseGames ? phasePicks / phaseGames : 0;
        return {
          champ: r.champ,
          score: round(r.score, 3),
          why: phasePicks >= 2
            ? `${phasePicks} of their ${phaseGames} ${phaseLabel} (${Math.round(gamesShare * 100)}% of games), ${r.their.wins}-${r.their.n - r.their.wins} on it`
            : `Rarely on it (${r.their ? r.their.n : 0} picks overall) — takes away a strong option`,
          evidence: r.their ? `${r.their.n} picks · ${Math.round(r.their.winRate * 100)}% WR` : "league sample",
        };
      }),
      picks: [],
      reason: "ban",
    };
  }

  const preview = available.map((champ) => {
    const rate = step.kind === "pick" ? teamChampionWeight(oppProfile, champ, gameNumber) : teamBanWeight(oppProfile, champ);
    return { champ, score: rate };
  }).sort((a, b) => b.score - a.score).slice(0, limit);
  return { bans: [], picks: [], preview, reason: "opponent-turn" };
}

const fmtSigned = (v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;

/** Build the list of champions used earlier in the series (Fearless pool). */
export function seriesUsed(series) {
  const used = [];
  for (let i = 0; i < series.gameIndex; i += 1) used.push(...series.games[i].allPicks());
  return [...new Set(used)];
}
