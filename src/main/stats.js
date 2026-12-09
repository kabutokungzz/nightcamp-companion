"use strict";

// Per account+hero, one record a day (and, since v0.9.1, one bucket an hour): coins gained
// or spent, EXP gained or lost, deaths, seconds in the world. The manager's charts and the
// CSV export read only this module.
const path = require("node:path");
const fs = require("node:fs");
const { userData, statsFile } = require("./env");
const { log, warn } = require("./log");

const stats = {};
let statsTimer = null;

function localDay(d) {
  const x = d || new Date();
  return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0");
}

// the object is mutated in place: the QA harness and the chart reader hold this reference
function loadStats() {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(statsFile, "utf8")); } catch { raw = null; }
  for (const k of Object.keys(stats)) delete stats[k];
  if (raw && typeof raw === "object") Object.assign(stats, raw);
}

function saveStatsSoon() {
  if (statsTimer) return; // throttle, never reset: the probe runs every 2 s
  statsTimer = setTimeout(() => {
    statsTimer = null;
    try { fs.writeFileSync(statsFile, JSON.stringify(stats)); } catch { /* ignore */ }
  }, 8000);
}

function flushStats() {
  clearTimeout(statsTimer);
  statsTimer = null;
  try { fs.writeFileSync(statsFile, JSON.stringify(stats)); } catch { /* ignore */ }
}

function statsKey(account, hero) {
  return (account || "?") + "|" + (hero || "?");
}

function statsDay(rec, key) {
  const day = rec.days[key] || (rec.days[key] = { coinsGain: 0, coinsSpend: 0, xpGain: 0, xpLost: 0, deaths: 0, seconds: 0, levels: 0 });
  return day;
}

// the same deltas also land in the day's own hour bucket. Nothing is created for an
// hour until it has a number to keep, so an old stats.json stays as it is.
function statsHour(day, hour) {
  if (!day.hours || typeof day.hours !== "object") day.hours = {};
  const k = String(hour);
  let v = day.hours[k];
  if (!v || typeof v !== "object") {
    v = day.hours[k] = { coinsGain: 0, coinsSpend: 0, xpGain: 0, xpLost: 0, deaths: 0, seconds: 0 };
  }
  return v;
}

function trackStats(s, st) {
  const h = st && st.hero;
  if (!h || st.kind !== "game") {
    // a relogin starts a fresh baseline; anything else would read as a giant delta
    if (s.lastKind && s.lastKind === "game" && st.kind !== "game") {
      s.lastCoins = undefined; s.lastXpPct = undefined; s.lastLv = undefined; s.lastDead = undefined; s.lastAt = undefined;
    }
    s.lastKind = st.kind;
    return;
  }
  const key = statsKey(st.account, h.name);
  let rec = stats[key];
  if (!rec) rec = stats[key] = { account: st.account || "", name: h.name || "", days: {} };
  const when = new Date();
  const day = statsDay(rec, localDay(when));
  let hour = null;
  const H = () => hour || (hour = statsHour(day, when.getHours()));
  const now = Date.now();
  const coins = Number(h.coinsNum);
  if (Number.isFinite(coins) && Number.isFinite(s.lastCoins)) {
    const d = coins - s.lastCoins;
    if (d > 0) { day.coinsGain += d; H().coinsGain += d; }
    else if (d < 0) { day.coinsSpend += -d; H().coinsSpend += -d; }
  }
  s.lastCoins = Number.isFinite(coins) ? coins : s.lastCoins;
  if (typeof h.xpPct === "number") {
    if (Number.isFinite(s.lastXpPct) && s.lastLv === h.lv) {
      const d = h.xpPct - s.lastXpPct;
      if (d > 0) { day.xpGain += d; H().xpGain += d; }
      else if (d < 0) { day.xpLost += -d; H().xpLost += -d; }
    } else if (Number.isFinite(s.lastLv) && h.lv > s.lastLv) {
      const up = Math.max(0, 100 - (s.lastXpPct || 0)) + h.xpPct;
      day.levels += h.lv - s.lastLv;
      day.xpGain += up;
      H().xpGain += up;
    }
    s.lastXpPct = h.xpPct;
    s.lastLv = h.lv;
  }
  if (h.dead && !s.lastDead) { day.deaths += 1; H().deaths += 1; }
  s.lastDead = !!h.dead;
  if (s.lastAt) {
    const sec = Math.min(10, Math.max(0, (now - s.lastAt) / 1000));
    day.seconds += sec;
    H().seconds += sec;
  }
  s.lastAt = now;
  s.lastKind = st.kind;
  saveStatsSoon();
}

function statsSeries(key, days) {
  const n = Math.max(1, Math.min(120, Number(days) | 0 || 7));
  const rec = stats[key] || null;
  const out = [];
  const today = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const k = localDay(d);
    const v = (rec && rec.days && rec.days[k]) || { coinsGain: 0, coinsSpend: 0, xpGain: 0, xpLost: 0, deaths: 0, seconds: 0, levels: 0 };
    out.push({ date: k, coinsGain: Math.round(v.coinsGain), coinsSpend: Math.round(v.coinsSpend), xpGain: Math.round(v.xpGain * 10) / 10, xpLost: Math.round(v.xpLost * 10) / 10, deaths: v.deaths | 0, seconds: Math.round(v.seconds), levels: v.levels | 0 });
  }
  return { key: key, name: (rec && rec.name) || "", account: (rec && rec.account) || "", days: out };
}

// the last N local clock hours (1..48), oldest first. A quiet hour is a zero row, not a gap,
// so the chart keeps its x labels; hours before this version have no bucket and read zero.
function statsHourly(key, hours) {
  const n = Math.max(1, Math.min(48, Number(hours) | 0 || 24));
  const rec = stats[key] || null;
  const now = new Date();
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), 0, 0, 0).getTime();
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(base - i * 3600000);
    const date = localDay(d), hour = d.getHours();
    const day = rec && rec.days && rec.days[date];
    const v = (day && day.hours && day.hours[String(hour)]) || null;
    out.push({
      date: date,
      hour: hour,
      coinsGain: Math.round(Number(v && v.coinsGain) || 0),
      coinsSpend: Math.round(Number(v && v.coinsSpend) || 0),
      xpGain: Math.round((Number(v && v.xpGain) || 0) * 10) / 10,
      xpLost: Math.round((Number(v && v.xpLost) || 0) * 10) / 10,
      deaths: (Number(v && v.deaths) || 0) | 0,
      seconds: Math.round(Number(v && v.seconds) || 0),
    });
  }
  return out;
}

// CSV for Excel: UTF-8 BOM (Thai in the path/name survives), CRLF, the exact header the UI
// documents. Every day in the window is a row (zeros for a day with no record).
function csvSafe(s) {
  return String(s || "").replace(/[^A-Za-z0-9_-]+/g, "");
}

function statsCsv(key, days) {
  const n = Math.max(1, Math.min(3650, Number(days) | 0 || 7));
  const rec = stats[key] || null;
  const base = csvSafe(rec && rec.name) || csvSafe(String(key || "").replace(/\|/g, "-")) || "stats";
  const dir = path.join(userData, "exports");
  const file = path.join(dir, base + "-" + n + "d.csv");
  const lines = ["date,coinsGain,coinsSpend,xpGain,xpLost,deaths,seconds,levels"];
  const today = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const v = (rec && rec.days && rec.days[localDay(d)]) || null;
    lines.push([
      localDay(d),
      Math.round(Number(v && v.coinsGain) || 0),
      Math.round(Number(v && v.coinsSpend) || 0),
      Math.round((Number(v && v.xpGain) || 0) * 10) / 10,
      Math.round((Number(v && v.xpLost) || 0) * 10) / 10,
      (Number(v && v.deaths) || 0) | 0,
      Math.round(Number(v && v.seconds) || 0),
      (Number(v && v.levels) || 0) | 0,
    ].join(","));
  }
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, "\uFEFF" + lines.join("\r\n") + "\r\n", "utf8");
  } catch (e) {
    warn("stats.csv.failed", { days: n, error: String(e && e.message).slice(0, 160) });
    return { ok: false, why: "write", path: "" };
  }
  log("stats.csv", { days: n, rows: lines.length - 1 }); // no key: it holds the account
  return { ok: true, path: file };
}

module.exports = {
  stats,
  loadStats,
  saveStatsSoon,
  flushStats,
  trackStats,
  statsSeries,
  statsHourly,
  statsCsv,
  localDay,
  statsDay,
};
