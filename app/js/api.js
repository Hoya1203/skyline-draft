// Data access: static JSON written by pipeline/build.py.
const cache = new Map();

async function getJSON(path) {
  if (cache.has(path)) return cache.get(path);
  const res = await fetch(path, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  const data = await res.json();
  cache.set(path, data);
  return data;
}

export async function loadMeta() { return getJSON("data/meta.json"); }
export async function loadTeams() { return getJSON("data/teams.json"); }
export async function loadChampions() { return getJSON("data/champions.json"); }
export async function loadModel() { return getJSON("data/model.json"); }

export async function loadProfile(teamId) {
  return getJSON(`data/profiles/${teamId}.json`);
}

export async function loadAllProfiles(teamIds) {
  return Promise.all(teamIds.map(loadProfile));
}
