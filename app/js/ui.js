// Small DOM + formatting helpers shared by the views.
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "html") node.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "dataset") Object.assign(node.dataset, v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

export const clear = (node) => { while (node.firstChild) node.removeChild(node.firstChild); return node; };
export const pct = (v, digits = 0) => (v == null ? "—" : `${(v * 100).toFixed(digits)}%`);
export const signed = (v, digits = 2) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(digits)}`);
export const num = (v) => (v == null ? "—" : Number(v).toLocaleString("en-US"));

export function initials(name) {
  return (name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
}

export function chip(text, tone = "") {
  return el("span", { class: `chip ${tone}`.trim() }, text);
}

export function barList(rows, { tone = "", valueLabel = () => "" } = {}) {
  const max = Math.max(...rows.map((r) => r.value), 0.0001);
  return el("div", { class: "bars" },
    rows.map((r) => el("div", { class: "bar-row", title: r.title || `${r.label}: ${valueLabel(r)}` },
      el("span", { class: "nm" }, r.label),
      el("span", { class: "track" }, el("span", { class: `fill ${tone}`, style: `width:${Math.max(3, (r.value / max) * 100)}%` })),
      el("span", { class: "val" }, valueLabel(r)),
    )));
}

/** Horizontal bar rows are CSS; this is the small SVG chart for game splits. */
export function gameSplitChart(profile) {
  const rows = profile.byGameNumber || [];
  const w = 640, h = 168, pad = { l: 34, r: 18, t: 14, b: 26 };
  const innerW = w - pad.l - pad.r;
  const innerH = h - pad.t - pad.b;
  const slot = innerW / Math.max(rows.length, 1);
  const barW = Math.min(46, slot * 0.46);
  const y = (v) => pad.t + innerH * (1 - v);
  const bars = rows.map((r, i) => {
    const x = pad.l + slot * i + slot / 2;
    const barH = innerH * r.winRate;
    return `<g>
      <rect x="${x - barW / 2}" y="${y(r.winRate)}" width="${barW}" height="${Math.max(1, barH)}" rx="4" fill="url(#barfill)"></rect>
      <text x="${x}" y="${y(r.winRate) - 6}" text-anchor="middle" font-size="10.5" fill="#b7c6dd">${Math.round(r.winRate * 100)}%</text>
      <text x="${x}" y="${h - 8}" text-anchor="middle" font-size="11" fill="#7f93b2">G${r.n}</text>
      <text x="${x}" y="${h - 0}" text-anchor="middle" font-size="9" fill="#55688a">${r.games}g</text>
    </g>`;
  }).join("");
  const grid = [0, 0.25, 0.5, 0.75, 1].map((v) =>
    `<line x1="${pad.l}" x2="${w - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="#16223a" stroke-width="1"></line>
     <text x="${pad.l - 6}" y="${y(v) + 3}" text-anchor="end" font-size="9.5" fill="#55688a">${Math.round(v * 100)}</text>`).join("");
  const half = `<line x1="${pad.l}" x2="${w - pad.r}" y1="${y(0.5)}" y2="${y(0.5)}" stroke="#2b4a76" stroke-dasharray="3 4" stroke-width="1"></line>`;
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Win rate by game number for ${profile.name}">
    <defs><linearGradient id="barfill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#58d3ff"></stop><stop offset="1" stop-color="#2e6bff"></stop>
    </linearGradient></defs>
    ${grid}${half}${bars}
  </svg>`;
}

export function valueErosionChart(profile) {
  const fl = profile.fearless || {};
  const rows = [
    { label: "Games 1-2", v: fl.avgPickValueEarly },
    { label: "Game 3+", v: fl.avgPickValueLate },
  ].filter((r) => r.v != null);
  if (rows.length < 2) return "";
  const min = Math.min(...rows.map((r) => r.v)) - 0.05;
  const max = Math.max(...rows.map((r) => r.v)) + 0.05;
  const w = 640, h = 120, pad = { l: 46, r: 20, t: 18, b: 26 };
  const x = (i) => pad.l + (i * (w - pad.l - pad.r)) / (rows.length - 1);
  const y = (v) => pad.t + (h - pad.t - pad.b) * (1 - (v - min) / (max - min || 1));
  const path = rows.map((r, i) => `${i === 0 ? "M" : "L"} ${x(i)} ${y(r.v)}`).join(" ");
  const dots = rows.map((r, i) => `<circle cx="${x(i)}" cy="${y(r.v)}" r="4" fill="#ffb057"></circle>
    <text x="${x(i)}" y="${y(r.v) - 9}" text-anchor="middle" font-size="10.5" fill="#ffdcb0">${r.v >= 0 ? "+" : ""}${r.v.toFixed(3)}</text>
    <text x="${x(i)}" y="${h - 6}" text-anchor="middle" font-size="10.5" fill="#7f93b2">${r.label}</text>`).join("");
  return `<svg class="chart" style="height:120px" viewBox="0 0 ${w} ${h}" role="img" aria-label="Mean pick value by game phase">
    <line x1="${pad.l}" x2="${w - pad.r}" y1="${y((min + max) / 2)}" y2="${y((min + max) / 2)}" stroke="#16223a"></line>
    <path d="${path}" fill="none" stroke="#ffb057" stroke-width="2"></path>${dots}</svg>`;
}

let toastTimer = null;
export function toast(message) {
  let node = document.querySelector(".toast");
  if (!node) {
    node = el("div", { class: "toast", role: "status", "aria-live": "polite" });
    document.body.append(node);
  }
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("show"), 2400);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = el("textarea", { style: "position:fixed;left:-9999px" });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

export function downloadText(filename, text) {
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
