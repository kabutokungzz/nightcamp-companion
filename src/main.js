"use strict";

// Night Camp Monitor — a personal 2-screen companion for the Night Camp web game.
//
//  - one window per account, each with its own persistent session partition
//  - the manager window reads the status the player can already see on screen
//    (the game's own HUD/values, never a packet or a hidden channel)
//  - "park" hides a screen: the game stops drawing but keeps its timers, so the
//    hero stays online (the game's keeprun.js already knows an Electron window)
//  - "mobile" turns on the game's own mobile HUD (nightcamp.touch.v1), the same
//    switch as ESC > ตั้งค่า > ปุ่มแบบมือถือ
//  - Windows toasts on its own transitions (offline / death / low HP), per day and per hour
//    stats with a CSV export, and a sign-in that fills the game's own form from the saved
//    password (DPAPI) — never a hidden channel, never a bypass
//  - every action and every state change goes to companion-<day>.log + .jsonl

const { app, BrowserWindow, ipcMain, Menu, shell, screen, session, safeStorage, Notification } = require("electron");
const { execFile } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");

const GAME_URL = (process.env.NC_GAME_URL || "https://play.nightcamp.app/").trim();
let GAME_ORIGIN = "https://play.nightcamp.app";
try { GAME_ORIGIN = new URL(GAME_URL).origin; } catch { console.error("[nc] bad NC_GAME_URL:", GAME_URL); }
const MAX_SLOTS = 2; // the game's own cap is 2 windows per machine, so the app is built for the same two
const POLL_MS = 2000;
const PROBE_TIMEOUT_MS = 12000; // a slow machine answers late; the card must not call that an error

let managerWin = null;
let quitting = false;
let quitLogged = false;
let saveTimer = null;
let pollTimer = null;

const slots = new Map(); // n -> slot
const state = { slots: {}, manager: null, notify: true };

// ---------------------------------------------------------------- paths / log

app.setName("Night Camp Monitor");
// the toast's identity on Windows: the installer's appId, so the banner and the
// action-centre entry belong to this app and not to electron.exe or "Electron"
if (process.platform === "win32") {
  try { app.setAppUserModelId("local.nightcamp.companion"); } catch { /* older Windows: the toast still shows */ }
}
// the owner's browser is Thai; the game follows the browser's language
if (!process.env.NC_LANG) app.commandLine.appendSwitch("lang", "th-TH");
const userData = app.getPath("userData");
const logDir = path.join(userData, "logs");
const sleepDir = path.join(userData, "sleep");
const stateFile = path.join(userData, "state.json");
const credsFile = path.join(userData, "creds.json");
const statsFile = path.join(userData, "stats.json");
try { fs.mkdirSync(sleepDir, { recursive: true }); } catch { /* ignore */ }

// slot -> { user, pass (DPAPI base64) }; the password never leaves this machine and is
// never written to the log
let credsCache = {};
function loadCreds() {
  try {
    const raw = JSON.parse(fs.readFileSync(credsFile, "utf8"));
    credsCache = raw && typeof raw === "object" ? raw : {};
  } catch { credsCache = {}; }
  return credsCache;
}
function saveCreds() {
  try { fs.writeFileSync(credsFile, JSON.stringify(credsCache)); } catch { /* ignore */ }
}

// ---------------------------------------------------------------- stats (a day a hero)
// coins: what the HUD's coin line gained / lost (sales, repairs and potions move it too);
// xp: percent of the level gained / lost (a death takes some); deaths: dead transitions;
// seconds: time spent in the world. Kept per account+hero, one record a day, for the graphs.
let stats = {};
let statsTimer = null;
function localDay(d) {
  const x = d || new Date();
  return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0");
}
function loadStats() {
  try { stats = JSON.parse(fs.readFileSync(statsFile, "utf8")) || {}; } catch { stats = {}; }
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
  try { fs.writeFileSync(statsFile, JSON.stringify(stats)); } catch { /* ignore */ }
}
function statsKey(account, hero) {
  return (account || "?") + "|" + (hero || "?");
}
function statsDay(rec, key) {
  const day = rec.days[key] || (rec.days[key] = { coinsGain: 0, coinsSpend: 0, xpGain: 0, xpLost: 0, deaths: 0, seconds: 0, levels: 0 });
  return day;
}
// v0.9.1: the same deltas also land in the day's own hour bucket. Nothing is created for an
// hour until it has a number to keep, so an old stats.json stays as it is (days without hours).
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

const DAY = () => new Date().toISOString().slice(0, 10);
const stamp = () => new Date().toISOString();

function writeLog(level, ev, data) {
  if (!state.logging) return;
  const rec = { t: stamp(), lv: level, ev, ...(data || {}) };
  try {
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, `companion-${DAY()}.jsonl`), JSON.stringify(rec) + "\n");
    const tail = data && Object.keys(data).length ? " " + JSON.stringify(data) : "";
    fs.appendFileSync(path.join(logDir, `companion-${DAY()}.log`), `${rec.t} ${level.toUpperCase().padEnd(4)} ${ev}${tail}\n`);
  } catch { /* a full disk must not stop the game */ }
}
const log = (ev, data) => writeLog("info", ev, data);
const warn = (ev, data) => writeLog("warn", ev, data);
const logErr = (ev, data) => writeLog("error", ev, data);

// ---------------------------------------------------------------- toasts (Windows)
// One Windows notification per event, at most one of a kind per slot a minute. The body holds
// only what the card already shows (hero, map, HP); nothing secret ever goes in there.
const NOTIFY_GAP_MS = 60000;
const liveNotes = new Set(); // a toast that is still on screen must not be collected

function notifySlot(s, kind, title, body) {
  try {
    if (!state.notify) return false;             // the owner's switch
    if (!s || !s.win || s.win.isDestroyed()) return false;
    if (s.parked) return false;                  // หลับ: the owner asked for quiet on that screen
    if (!Notification.isSupported()) {
      warn("notify.unsupported", { slot: s.n, kind });
      return false;
    }
    const now = Date.now();
    s.notifAt = s.notifAt || {};
    const last = Number(s.notifAt[kind]) || 0;
    if (now - last < NOTIFY_GAP_MS) {
      log("notify.rate", { slot: s.n, kind, waited: Math.round((now - last) / 1000) });
      return false;
    }
    s.notifAt[kind] = now;
    const note = new Notification({
      title: String(title || "Night Camp").slice(0, 120),
      body: String(body || "").slice(0, 240),
      silent: false,
    });
    liveNotes.add(note);
    note.on("close", () => liveNotes.delete(note));
    note.on("click", () => { liveNotes.delete(note); try { focusSlot(s.n); } catch { /* the card still opens it */ } });
    note.on("failed", (_e, err) => {
      liveNotes.delete(note);
      warn("notify.failed", { slot: s.n, kind, error: String(err || "").slice(0, 120) });
    });
    note.show();
    try { shell.beep(); } catch { /* no beep: the toast's own sound stays */ }
    log("notify.sent", { slot: s.n, kind });
    return true;
  } catch (e) {
    warn("notify.failed", { slot: s.n, kind, error: String(e && e.message).slice(0, 120) });
    return false;
  }
}

// the transitions the card already knows: online -> offline, alive -> dead, HP crossing 40 down
// (re-armed at 50). The flags move even with the switch off, so turning it back on never fires
// a toast for something that happened while it was quiet.
function maybeNotify(s, prev, next) {
  const p = prev || {}, n = next || {};
  const h = n.hero;
  if (!h || n.kind !== "game") return;
  if (s.notifyHero !== h.name) { s.notifyHero = h.name; s.notifyHpLow = false; }
  if (p.kind !== "game") return;
  const who = h.name || ("ช่อง " + s.n); // never the account (it can be an e-mail) in a toast
  const sameHero = !p.hero || (p.hero.name || "") === (h.name || "");
  // a map change (transferring/syncing/channel/...) is not a disconnect; a real drop is only
  // reported once it has lasted a few seconds
  const TRANSIENT = { connecting: 1, checking: 1, reconnecting: 1, syncing: 1, transferring: 1, channel: 1 };
  if (n.online) {
    s.offSince = 0;
  } else if (!TRANSIENT[n.net]) {
    if (!s.offSince) s.offSince = Date.now();
    if (Date.now() - s.offSince >= 4000) {
      notifySlot(s, "disconnect", "ช่อง " + s.n + " หลุดการเชื่อมต่อ", who + (n.map ? " · " + n.map : "") + " — กำลังลองต่อใหม่");
    }
  }
  if (sameHero && p.hero && !p.hero.dead && h.dead) {
    notifySlot(s, "death", who + " ตาย", "ช่อง " + s.n + (n.map ? " · " + n.map : "") + " — เปิดการ์ดช่อง " + s.n);
  }
  const pct = Number(h.hpPct);
  if (sameHero && Number.isFinite(pct) && !h.dead) {
    if (pct >= 50) s.notifyHpLow = false; // re-arm
    const was = p.hero ? Number(p.hero.hpPct) : NaN;
    if (!s.notifyHpLow && Number.isFinite(was) && was > 40 && pct <= 40) {
      s.notifyHpLow = true;
      const hp = Math.round(Number(h.hp) || 0), max = Math.round(Number(h.maxHp) || 0);
      notifySlot(s, "hp", "HP ต่ำ " + Math.round(pct) + "%", who + (max ? " · " + hp + "/" + max : "") + " · ช่อง " + s.n);
    }
  }
}

// every call into a page has a deadline: a hung renderer must not hold an action forever
function withTimeout(p, ms) {
  let t = null;
  return Promise.race([
    p,
    new Promise((_, reject) => { t = setTimeout(() => reject(new Error("timeout")), ms || 5000); }),
  ]).finally(() => { if (t) clearTimeout(t); });
}

// ---------------------------------------------------------------- state file

function loadState() {
  let had = false;
  try {
    const raw = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    if (raw && typeof raw === "object") {
      had = true;
      if (raw.slots && typeof raw.slots === "object") state.slots = raw.slots;
      if (raw.manager && typeof raw.manager === "object") state.manager = raw.manager;
      if (typeof raw.logging === "boolean") state.logging = raw.logging;
      if (typeof raw.notify === "boolean") state.notify = raw.notify;
    }
  } catch { /* first run */ }
  // a machine that already had this app keeps logging; a fresh install (another person's PC) starts quiet
  if (typeof state.logging !== "boolean") state.logging = had;
  if (typeof state.notify !== "boolean") state.notify = true; // toasts are on until the owner turns them off
  for (let n = 1; n <= MAX_SLOTS; n++) slotState(n);
}

function slotState(n) {
  if (!state.slots[n] || typeof state.slots[n] !== "object") {
    state.slots[n] = { open: n === 1, mobile: false };
  }
  return state.slots[n];
}

function flushState() {
  clearTimeout(saveTimer);
  try { fs.writeFileSync(stateFile, JSON.stringify(state, null, 2)); } catch (e) { warn("state.save.failed", { error: String(e && e.message) }); }
}

function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushState, 350);
}

// ---------------------------------------------------------------- probe (read-only, the page's own values)

const PROBE_JS = `(() => {
  const NC = window.NC || null;
  const g = NC && NC.game || null;
  const p = g && g.player || null;
  const q = (s) => document.querySelector(s);
  const txt = (el) => el ? String(el.textContent || "").replace(/\\s+/g, " ").trim() : "";
  const shown = (el) => !!el && el.getClientRects().length > 0;
  const out = {
    href: location.href, ready: !!NC, at: Date.now(),
    lobby: false, login: false, intro: false, inHud: false, account: "",
    net: (NC && NC.Online && NC.Online.status) || "", online: false,
    badge: "", badgeBad: false, hero: null, map: ""
  };
  const accName = q(".cs-acct .cs-acct-name"), accBox = q(".cs-acct");
  const accText = accBox && !accBox.hidden ? txt(accName) : "";
  const signedOut = /ยังไม่ได้เข้าสู่ระบบ|Not signed in/.test(accText);
  if (accText && !signedOut) out.account = accText.replace(/^(บัญชี|Account)\\s*:\\s*/i, "").trim();
  const intro = q("#intro");
  out.intro = shown(intro) && !intro.classList.contains("out");
  out.lobby = shown(q(".cs-root"));
  out.login = signedOut || (!out.account && shown(q(".cs-login"))) || shown(q(".cs-keybox"));
  const form = q(".cs-form");
  if (shown(form)) out.login = true;
  const hud = q("#hud");
  out.inHud = !!(hud && hud.children.length > 0);
  const badge = q("#hud > .ol-badge");
  if (badge) {
    out.badge = txt(badge).slice(0, 120);
    out.badgeBad = badge.classList.contains("bad") || badge.classList.contains("wait");
  }
  out.online = out.net === "online";
  out.mobileOn = !!(NC && NC.Mobile && NC.Mobile.on);
  out.psave = !!(NC && NC.PowerSave && NC.PowerSave.on);
  out.gfx = (NC && NC.Gfx && NC.Gfx.S && NC.Gfx.S.mode) || "";
  const abs = (u) => { try { return u ? new URL(String(u), document.baseURI).href : ""; } catch (e) { return ""; } };
  // the hero is read whenever the game has one, online or not: a reconnecting screen keeps its
  // last hero (kind "game", online false -> the manager's ออฟไลน์ badge) instead of dropping it
  if (!out.lobby && !out.login && !out.intro && p && NC.HudView && typeof NC.HudView.hero === "function") {
    try {
      const h = NC.HudView.hero(p);
      let weight = null;
      try {
        const L = NC.Weight && typeof NC.Weight.of === "function" ? NC.Weight.of(p) : null;
        if (L) weight = { w: L.w, cap: L.cap, pct: L.pct, band: L.band, note: (NC.Weight.BAND_NOTES || [])[L.band] || "" };
      } catch (e) { /* the hero still shows */ }
      let dur = [];
      try {
        const du = (NC.OnlineWorld && NC.OnlineWorld.snap && NC.OnlineWorld.snap.self && NC.OnlineWorld.snap.self.dur) || null;
        if (du) dur = Object.keys(du).map(function (k) { return { slot: k, v: Math.max(0, Math.min(100, Math.round(du[k]))) }; })
          .sort(function (a, b) { return a.v - b.v; });
      } catch (e) { /* the hero still shows */ }
      let skills = [], pots = [], buffs = [];
      try {
        skills = NC.HudView.slots(p).map(function (s) {
          return { k: s.k, name: s.name || "", icon: abs(s.icon), cd: s.cd | 0, cdText: s.cdText || "", lv: s.lv || "", empty: !!s.empty, ult: !!s.ult };
        });
      } catch (e) { /* no skill bar */ }
      try {
        pots = [1, 2, 3, 4].map(function (n) {
          const x = NC.HudView.pot(p, n) || {};
          return { n: n, name: x.name || "", icon: abs(x.icon), count: x.count | 0, cd: x.cd | 0, empty: !!x.empty };
        });
      } catch (e) { /* no bottles */ }
      try {
        buffs = (NC.HudBuffs ? NC.HudBuffs.list(p) : []).map(function (b) {
          return { k: b.k, kind: b.kind || "", icon: abs(b.icon), t: b.t || "", title: b.title || "", bad: !!b.bad };
        });
      } catch (e) { /* no buffs row */ }
      let autoSet = null;
      try {
        const A = NC.Auto && NC.Auto.set;
        if (A) {
          const C = NC.AutoPremium && NC.AutoPremium.cfg ? NC.AutoPremium.cfg() : null;
          const S = (C && C.sell) || null;
          let party = [];
          try {
            const pn = NC.PartyNet;
            if (pn && pn.others) {
              const lead = pn.roster && pn.roster() ? pn.roster().lead : null;
              for (const k of pn.others()) {
                const w = pn.where ? pn.where(k) : null;
                party.push({
                  key: String(k),
                  name: (pn.nameOf ? pn.nameOf(k) : String(k)) || String(k),
                  leader: lead === k,
                  map: (w && w.map) || "",
                  here: !!(w && w.map && g && w.map === g.mapId)
                });
              }
            }
          } catch (e) { /* no party */ }
          autoSet = {
            on: S ? !!S.on : false, fix: S ? !!S.fix : false, fixAt: S ? Math.round((S.fixAt || 0) * 100) : 0,
            buy: S ? !!S.buy : false, red: S ? (S.red | 0) : 0, blue: S ? (S.blue | 0) : 0, atCamp: S ? !!S.atCamp : false,
            at: S && typeof S.at === "number" ? S.at : null,
            mode: A.mode === "support" ? "support" : "farm", supFight: !!A.supFight, supLock: A.supLock || "",
            supportJob: !!(NC.AutoSupport && NC.AutoSupport.supportJob ? NC.AutoSupport.supportJob(p.job) : (NC.isSupportJob && NC.isSupportJob(p.job))),
            hasPack: !!(NC.AutoPremium && NC.AutoPremium.days ? NC.AutoPremium.days() > 0 : (NC.AutoPremium && NC.AutoPremium.has && NC.AutoPremium.has())),
            party: party,
            sell: S ? {
              on: !!S.on, at: S.at, atCamp: !!S.atCamp, fix: !!S.fix, fixAt: S.fixAt, keepLuck: !!S.keepLuck,
              matAuto: !!S.matAuto, matPrice: S.matPrice | 0, buy: !!S.buy, red: S.red | 0, blue: S.blue | 0,
              redSize: S.redSize || "auto", blueSize: S.blueSize || "auto", gearBy: S.gearBy || {}
            } : null,
            rules: (function () {
              const R = NC.AutoPremium && NC.AutoPremium.RULES;
              if (!R) return null;
              return {
                sellAt: { min: R.sellAt.min, max: R.sellAt.max, step: R.sellAt.step },
                fixAt: R.fixAt, potSize: R.potSize, potMax: R.potMax, potStepN: R.potStepN, priceSteps: R.priceSteps,
                groups: (R.groups || []).map(function (g) { return [g[0], g[1]]; }), sellGear: R.sellGear
              };
            })(),
            farm: {
              boss: !!A.boss, loot: !!A.loot, rest: !!A.rest, flee: !!A.flee, retaliate: !!A.retaliate,
              share: !!A.share, group: !!A.group, skills: !!A.skills, skillOnly: !!A.skillOnly, rise: !!A.rise,
              range: A.range === "near" ? "near" : "map", radius: A.radius | 0, lootWhen: A.lootWhen === "near" ? "near" : "fight",
              hpPot: Number(A.hpPot) || 0, spPot: Number(A.spPot) || 0
            },
            stop: C && C.stop ? { on: !!C.stop.on, mode: C.stop.mode === "at" ? "at" : "after", hours: C.stop.hours, at: C.stop.at, end: C.stop.end === "here" ? "here" : "camp" } : null,
            hop: C && C.hop ? { on: !!C.hop.on, n: C.hop.n } : null,
            low: C && C.low ? { on: !!C.low.on, at: C.low.at } : null,
            fall: C && C.fall ? { again: C.fall.again } : null,
            tix: C && C.tix ? { exp: !!C.tix.exp, job: !!C.tix.job, drop: !!C.tix.drop } : null,
            sup: { dist: A.supDist || "mid", heal: Number(A.supHeal) || 0.7, warp: A.supWarp !== false, pay: !!A.supPay }
          };
        }
      } catch (e) { /* the hero still shows */ }
      out.hero = {
        name: h.name, job: h.job, lv: h.lv, jobLv: h.jobLv,
        hp: h.hp, maxHp: h.maxHp, sp: h.sp, maxSp: h.maxSp,
        hpPct: Math.round(h.hpPct * 10) / 10, spPct: Math.round(h.spPct * 10) / 10,
        xpPct: Math.round(h.xpPct * 10) / 10, xpText: h.xpText,
        jxpText: h.jxpText, coins: h.coins,
        coinsNum: Number(p.coins) || 0,
        auto: !!(NC.Auto && NC.Auto.on),
        dead: !!(p.dead > 0),
        sit: !!p.sit,
        ch: (NC.Online && ((NC.Online.snap && NC.Online.snap.channelId) || NC.Online.channelId)) || "",
        rtt: (NC.Online && NC.Online.rtt != null) ? Math.round(NC.Online.rtt) : null,
        pots: { red: p.potions | 0, blue: p.spPotions | 0 },
        potTotal: {
          red: (NC.POT && NC.POT.count) ? NC.POT.count(p, "red") : 0,
          blue: (NC.POT && NC.POT.count) ? NC.POT.count(p, "blue") : 0
        },
        weight: weight,
        dur: dur,
        skills: skills,
        bottles: pots,
        buffs: buffs,
        autoSet: autoSet
      };
    } catch (e) { out.hero = { error: String(e && e.message) }; }
  }
  try {
    const mid = g && (typeof g.mapId === "string" ? g.mapId : (g.mapId && g.mapId.id) || (typeof g.map === "string" ? g.map : ""));
    if (mid) out.map = (NC.MAPS && NC.MAPS[mid] && NC.MAPS[mid].name) || mid;
    out.mapId = mid || "";
  } catch (e) { /* ignore */ }
  return out;
})()`;

// what a sleeping slot keeps of the page: its tab storage. The partition keeps cookies and
// localStorage on disk by itself; sessionStorage is this window's own and would be lost.
const SNAP_JS = `(() => {
  const ls = {}, ss = {};
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); ls[k] = localStorage.getItem(k); } } catch (e) {}
  try { for (let i = 0; i < sessionStorage.length; i++) { const k = sessionStorage.key(i); ss[k] = sessionStorage.getItem(k); } } catch (e) {}
  return { ls: ls, ss: ss };
})()`;

function deriveStatus(r) {
  if (!r) return { kind: "loading" };
  if (r.hero && !r.hero.error) {
    return {
      kind: "game", account: r.account, hero: r.hero, map: r.map || "", mapId: r.mapId || "",
      net: r.net, online: r.online, badge: r.badge, badgeBad: r.badgeBad, href: r.href,
      mobileOn: r.mobileOn, psave: r.psave, gfx: r.gfx,
    };
  }
  if (r.login) return { kind: "login", account: r.account, href: r.href };
  if (r.lobby) return { kind: "lobby", account: r.account, href: r.href };
  if (r.intro) return { kind: "intro", account: r.account, href: r.href };
  if (r.inHud && r.online) return { kind: "game", account: r.account, href: r.href, mapId: r.mapId || "", net: r.net, online: r.online, badge: r.badge, badgeBad: r.badgeBad, mobileOn: r.mobileOn, psave: r.psave, gfx: r.gfx };
  return { kind: "loading", account: r.account, href: r.href };
}

async function probeSlot(s) {
  if (s.probing) return;
  if (s.nextAt && Date.now() < s.nextAt) return;
  const win = s.win;
  if (!win || win.isDestroyed()) return;
  const wc = win.webContents;
  if (wc.isLoading()) {
    if (s.status.kind !== "loading" && s.status.kind !== "error") setStatus(s, { kind: "loading" });
    return;
  }
  const gen = s.probeGen || 0;
  s.probing = true;
  const t0 = Date.now();
  let tid = null;
  try {
    const r = await Promise.race([
      wc.executeJavaScript(PROBE_JS, false),
      new Promise((_, reject) => { tid = setTimeout(() => reject(new Error("probe timeout")), PROBE_TIMEOUT_MS); }),
    ]);
    if ((s.probeGen || 0) !== gen) return; // the page navigated while this read was in flight
    const next = deriveStatus(r);
    // a failed main-frame load leaves an error page with no NC at all: its answer looks like an
    // empty document. Keep the error (and the reason) until a real game document answers.
    const keepError = next.kind === "loading" && !r.ready && s.status && s.status.kind === "error";
    if (!keepError) setStatus(s, next);
    maybeSafety(s);
    maybeDefend(s);
    s.probeBackoff = 0;
    // a slow answer slows the polling of that screen only; a fast one keeps the 2 s tick
    s.nextAt = Date.now() - t0 > 1500 ? Date.now() + 6000 : 0;
  } catch (e) {
    if (String(e && e.message) === "probe timeout") {
      // the screen is busy, not broken: keep the last known status and back off further each time
      s.probeBackoff = Math.min((s.probeBackoff || 4000) * 2, 30000);
      if (!s.lastTimeout || Date.now() - s.lastTimeout > 60000) {
        warn("slot.probe.timeout", { slot: s.n, waited: PROBE_TIMEOUT_MS, backoff: s.probeBackoff });
        s.lastTimeout = Date.now();
      }
      s.nextAt = Date.now() + s.probeBackoff;
    } else if (s.status.kind !== "loading" && s.status.kind !== "error") {
      setStatus(s, { kind: "loading" });
    }
    // navigation in flight or a busy page: the next tick reads it again
  } finally {
    if (tid) clearTimeout(tid);
    s.probing = false;
  }
}

// a write should show on the card at once: read that screen again before the snapshot goes
// back, so a toggle or the safe-support preset is reported from what the game really has.
// A busy screen must not hold the click for the full probe timeout; its next tick updates.
async function refreshStatus(n) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return;
  for (let i = 0; i < 10 && s.probing; i++) await new Promise((r) => setTimeout(r, 100));
  s.nextAt = 0;
  await Promise.race([probeSlot(s), new Promise((r) => setTimeout(r, 2500))]);
}

function setStatus(s, next) {
  const prev = s.status || {};
  const prevAuto = JSON.stringify((prev.hero && prev.hero.autoSet) || null);
  const nextAuto = JSON.stringify((next.hero && next.hero.autoSet) || null);
  const changed = prev.kind !== next.kind
    || (prev.hero && next.hero && (prev.hero.lv !== next.hero.lv || prev.hero.name !== next.hero.name))
    || (!prev.hero && next.hero)
    || (!next.hero && prev.hero)
    || prev.account !== next.account
    || prev.online !== next.online
    || prev.badgeBad !== next.badgeBad
    || prev.psave !== next.psave
    || prev.mobileOn !== next.mobileOn
    || prev.gfx !== next.gfx
    || prevAuto !== nextAuto;
  s.status = next;
  try { trackStats(s, next); } catch { /* a stat line must never stop the probe */ }
  // event lines worth analysing later: deaths, AUTO, maps, low HP, worn gear, empty bottles
  try {
    const ph = prev.hero, nh = next.hero;
    if (ph && nh && next.kind === "game") {
      const who = { slot: s.n, hero: nh.name, heroLv: nh.lv };
      if (!ph.dead && nh.dead) log("slot.death", who);
      if (ph.dead && !nh.dead) log("slot.revive", who);
      if (!!ph.auto !== !!nh.auto) log("slot.auto.state", { ...who, on: !!nh.auto });
      if (prev.map !== next.map) log("slot.map", { ...who, map: next.map || "" });
      const low = 40, back = 50;
      if (!s.lowHp && nh.hpPct <= low) { s.lowHp = true; log("slot.hp.low", { ...who, hp: nh.hpPct }); }
      else if (s.lowHp && nh.hpPct >= back) { s.lowHp = false; log("slot.hp.back", { ...who, hp: nh.hpPct }); }
      const d0 = nh.dur && nh.dur[0] ? nh.dur[0].v : 100, dp = ph.dur && ph.dur[0] ? ph.dur[0].v : 100;
      if (d0 <= 0 && dp > 0) log("slot.dur.broken", { ...who, piece: nh.dur[0].slot });
      else if (d0 <= 20 && dp > 20) log("slot.dur.low", { ...who, piece: nh.dur[0].slot, v: d0 });
      const red = nh.bottles && nh.bottles[0] ? nh.bottles[0].count : null;
      const pred = ph.bottles && ph.bottles[0] ? ph.bottles[0].count : null;
      if (red === 0 && pred > 0) log("slot.potion.empty", { ...who, color: "red" });
    }
  } catch { /* a log line must never stop the probe */ }
  try { maybeNotify(s, prev, next); } catch { /* a toast must never stop the probe */ }
  if (changed) {
    if (next.kind === "game" && next.hero) {
      log("slot.status", { slot: s.n, kind: next.kind, account: next.account, hero: next.hero.name, heroLv: next.hero.lv, map: next.map, online: next.online, psave: !!next.psave, gfx: next.gfx || "", auto: next.hero.autoSet || null });
    } else if (next.kind === "error") {
      logErr("slot.status", { slot: s.n, kind: next.kind, error: next.error });
    } else {
      log("slot.status", { slot: s.n, kind: next.kind, account: next.account, online: next.online });
    }
  }
  // the values (HP/SP/EXP, RAM) reach the manager every tick; the log line above only on a change
  broadcast();
}

// ---------------------------------------------------------------- windows

function allowNavigation(url) {
  try {
    const u = new URL(url);
    return u.origin === GAME_ORIGIN || /(^|\.)nightcamp\.app$/.test(u.hostname);
  } catch { return false; }
}

// the window's bounds, kept inside the display it will open on: a size saved on a bigger
// screen (or while maximised) must not open a small screen full-width
function fitBounds(x, y, w, h) {
  const width = Math.max(420, Math.round(Number(w) || 1280));
  const height = Math.max(360, Math.round(Number(h) || 800));
  try {
    const px = Number.isFinite(x) ? Math.round(x + width / 2) : 0;
    const py = Number.isFinite(y) ? Math.round(y + height / 2) : 0;
    const a = screen.getDisplayNearestPoint({ x: px, y: py }).workArea;
    const cw = Math.min(width, a.width);
    const ch = Math.min(height, a.height);
    let cx = Number.isFinite(x) ? Math.round(x) : a.x + Math.round((a.width - cw) / 2);
    let cy = Number.isFinite(y) ? Math.round(y) : a.y + Math.round((a.height - ch) / 2);
    cx = Math.max(a.x, Math.min(cx, a.x + a.width - cw));
    cy = Math.max(a.y, Math.min(cy, a.y + a.height - ch));
    return { x: cx, y: cy, width: cw, height: ch };
  } catch {
    return { width, height };
  }
}

function createSlot(n, { focus = false, restore = false } = {}) {
  const st = slotState(n);
  const existing = slots.get(n);
  if (existing && existing.win && !existing.win.isDestroyed()) {
    if (focus) focusSlot(n);
    return existing;
  }

  const mobile = !!st.mobile;
  const width = Number(st.w) || (mobile ? 1024 : 1280);
  const height = Number(st.h) || (mobile ? 640 : 800);
  const snap = path.join(sleepDir, `slot${n}.json`);
  const pref = ["on", "off", "auto"].includes(st.restPref) ? st.restPref : "";
  const args = [`--nc-slot=${n}`];
  if (pref) {
    // a parked (หลับ) screen that never got its power-save pref back: put it back on this boot,
    // then drop it — a transient pref must not keep winning over the มือถือ toggle
    args.push(`--nc-pref=${pref}`);
    st.restPref = null;
    saveState();
  } else if (st.mobileSet && typeof st.mobile === "boolean") {
    // only an owner-set value: a slot that was never toggled leaves the game's own pref alone
    args.push(`--nc-mobile=${mobile ? 1 : 0}`);
  }
  if (restore && fs.existsSync(snap)) args.push(`--nc-restore=${snap}`);
  const win = new BrowserWindow({
    ...fitBounds(st.x, st.y, width, height),
    minWidth: 420, minHeight: 360,
    title: `Night Camp — ช่อง ${n}`,
    backgroundColor: "#0e0c18",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      partition: `persist:slot${n}`, // cookies + localStorage + sessionStorage per account
      preload: path.join(__dirname, "game-preload.js"),
      additionalArguments: args,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      // keep the game's timers at full speed when the screen is parked: keeprun.js steps the
      // world without drawing and the server's device check / AFK ping must still be answered
      backgroundThrottling: false,
    },
  });

  const s = { n, win, parked: false, mobile, status: { kind: "loading" }, lastProbeErr: 0 };
  slots.set(n, s);
  st.open = true;
  st.asleep = false;
  saveState();

  win.on("page-title-updated", (e) => e.preventDefault()); // the window stays "Night Camp — ช่อง N"

  win.on("ready-to-show", () => {
    if (!s.parked) win.show();
    log("slot.ready", { slot: n, mobile, bounds: win.getNormalBounds() });
    broadcast();
  });
  win.on("show", () => { if (s.parked) { s.parked = false; broadcast(); } });
  win.on("hide", () => { /* parked */ });
  win.on("move", () => { const b = win.getNormalBounds(); st.x = b.x; st.y = b.y; st.w = b.width; st.h = b.height; saveState(); });
  win.on("resize", () => { const b = win.getNormalBounds(); st.w = b.width; st.h = b.height; saveState(); });
  // a busy renderer is not a broken one: on a slow machine Electron fires this while the game
  // is loading or hitching. Keep the last status; the card fixes itself when it answers again.
  win.on("unresponsive", () => {
    warn("slot.unresponsive", { slot: n });
    s.nextAt = Date.now() + 5000;
  });
  win.on("responsive", () => {
    log("slot.responsive", { slot: n });
    s.nextAt = 0;
  });
  win.on("render-process-gone", (_e, d) => { logErr("slot.renderer.gone", { slot: n, reason: d && d.reason }); s.status = { kind: "error", error: (d && d.reason) || "crashed" }; broadcast(); });
  win.webContents.on("did-fail-load", (_e, code, desc, url, main) => {
    if (!main || code === -3) return; // -3 = ERR_ABORTED: a navigation replaced this one on purpose
    const text = String(desc || "load failed").slice(0, 120);
    logErr("slot.load.failed", { slot: n, code, desc: text, url: String(url || "").slice(0, 200) });
    // the error page answers the probe like an empty document, so the card has to be told
    // here; otherwise it says "กำลังโหลด" until the owner guesses to press รีโหลด
    s.probeGen = (s.probeGen || 0) + 1; // a read that started on the old page must not land on this status
    s.status = { kind: "error", error: text, code: code, href: String(url || "") };
    broadcast();
  });
  win.webContents.on("did-finish-load", () => {
    s.probeGen = (s.probeGen || 0) + 1; // ignore reads that started before this navigation
    s.nextAt = 0;
    s.probeBackoff = 0;
    const st = slotState(n);
    if (st.pendingSupport) {
      st.pendingSupport = false;
      saveState();
      applyMode(n, "support"); // the owner turned กันตัว off while the screen was closed
    }
    log("slot.loaded", { slot: n, url: String(win.webContents.getURL()).slice(0, 200) });
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    // every pop-up leaves for the real browser; the game's screens stay in their own window
    if (/^https?:/i.test(url)) { shell.openExternal(url); log("link.external", { slot: n, url: String(url).slice(0, 200) }); }
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (allowNavigation(url)) return;
    e.preventDefault();
    if (/^https?:/i.test(url)) { shell.openExternal(url); log("link.external", { slot: n, url: String(url).slice(0, 200) }); }
  });

  win.on("close", () => {
    const b = win.getNormalBounds(); st.x = b.x; st.y = b.y; st.w = b.width; st.h = b.height;
    if (!quitting) {
      st.open = false;
      // the owner closed a window a sleep still owned: that sleep did not finish, so the slot
      // must not keep saying "หลับ" with no window behind it
      if (s.sn || s.sleeping) st.asleep = false;
    }
    saveState();
    log("slot.window.close", { slot: n, quitting });
  });
  win.on("closed", () => {
    if (s.sn || s.sleeping) { st.asleep = false; saveState(); } // closed while a sleep was in flight
    slots.delete(n);
    if (!quitting) broadcast();
  });

  log("slot.open", { slot: n, mobile, url: GAME_URL, bounds: win.getNormalBounds() });
  win.loadURL(GAME_URL).catch((e) => {
    if (!e || e.code === "ERR_ABORTED") return;
    logErr("slot.load.error", { slot: n, error: String(e && e.message) });
    // nothing loaded and no did-fail-load: still show the error instead of a last "loading"
    if (slots.get(n) === s && s.status && s.status.kind === "loading") {
      s.status = { kind: "error", error: String((e && e.message) || e).slice(0, 120), href: GAME_URL };
      broadcast();
    }
  });
  broadcast();
  return s;
}

function focusSlot(n) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return;
  s.parked = false;
  if (s.win.isMinimized()) s.win.restore();
  s.win.show();
  s.win.focus();
  log("slot.focus", { slot: n });
  broadcast();
}

function parkSlot(n, on) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return;
  if (on) {
    s.parked = true;
    s.win.hide();
    log("slot.park", { slot: n });
  } else {
    s.parked = false;
    s.win.show();
    s.win.focus();
    log("slot.wake", { slot: n });
  }
  broadcast();
}

function reloadSlot(n) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return;
  log("slot.reload", { slot: n });
  s.status = { kind: "loading" };
  s.nextAt = 0;      // a probe timeout must not delay the first read of the new page
  s.probeBackoff = 0;
  s.win.webContents.reload();
  broadcast();
}

function closeSlot(n) {
  const st = slotState(n);
  const s = slots.get(n);
  if (s && s.win && !s.win.isDestroyed()) { s.win.close(); return; }
  if (st.asleep) {
    st.asleep = false; st.open = false; saveState();
    try { fs.unlinkSync(path.join(sleepDir, `slot${n}.json`)); } catch { /* no snapshot */ }
    try { session.fromPartition(`persist:slot${n}`).clearStorageData(); } catch { /* ignore */ }
    log("slot.forget", { slot: n });
    broadcast();
  }
}

// "หลับ": keep the page's tab storage on disk, then throw the whole renderer away.
// The character leaves the world (AUTO stops); waking loads the game again with the
// same account from the partition, so no password is typed.
function sleepSlot(n) {
  const s = slots.get(n);
  const st = slotState(n);
  if (!s || !s.win || s.win.isDestroyed() || s.sn) return;
  s.sn = true;
  (async () => {
    try {
      const data = await withTimeout(s.win.webContents.executeJavaScript(SNAP_JS, false), 5000);
      fs.writeFileSync(path.join(sleepDir, `slot${n}.json`), JSON.stringify({ at: Date.now(), ls: data.ls || {}, ss: data.ss || {} }));
      log("slot.sleep.snapshot", { slot: n, ls: Object.keys((data && data.ls) || {}).length, ss: Object.keys((data && data.ss) || {}).length });
    } catch (e) {
      warn("slot.sleep.snapshot.failed", { slot: n, error: String(e && e.message) });
    }
    // woken or closed while the snapshot was being read: that window is not ours to destroy
    if (s.snAbort) { s.snAbort = false; s.sn = false; return; }
    const gone = () => slots.get(n) !== s || !s.win || s.win.isDestroyed();
    if (gone() || !st.open) { s.sn = false; return; } // the owner closed the window while we read it
    st.asleep = true;
    st.open = false;
    s.sleeping = true; // this sleep owns the window until the destroy below; close handlers check it
    saveState();
    log("slot.sleep", { slot: n });
    const backPref = st.restPref;
    let prefBack = backPref === "on"; // power-save forced "on" and the player's own pref was "on"
    if (backPref && backPref !== "on") {
      try {
        await withTimeout(s.win.webContents.executeJavaScript(
          `(() => { const M = window.NC && NC.Mobile; if (M && M.set) M.set(${JSON.stringify(String(backPref))}); return true; })()`, true), 2500);
        prefBack = true;
      } catch { /* the next boot restores it from state (--nc-pref) */ }
    }
    if (prefBack && st.restPref) { st.restPref = null; saveState(); } // restored into the partition: no latch
    // woken or closed while the pref was being put back: never destroy a window taken back
    if (s.snAbort || gone() || !st.asleep) {
      s.snAbort = false; s.sleeping = false; s.sn = false;
      const cur = slots.get(n); // the owner may already have reopened the slot: never mark that one asleep
      if (!cur || !cur.win || cur.win.isDestroyed()) { st.asleep = false; st.open = false; saveState(); }
      broadcast();
      return;
    }
    s.sn = false;       // the sleep owns the window from here: a destroy is the intended end
    s.sleeping = false; // (the closed handler only clears st.asleep when a sleep did not finish)
    try {
      s.win.destroy();
    } catch (e) {
      warn("slot.sleep.destroy.failed", { slot: n, error: String(e && e.message) });
      st.asleep = false; st.open = true; saveState(); // still alive: do not claim it is asleep
    }
    broadcast();
  })();
}

function wakeSlot(n) {
  const st = slotState(n);
  st.asleep = false;
  saveState();
  log("slot.wake.sleep", { slot: n });
  const s = slots.get(n);
  if (s && s.sn) s.snAbort = true; // a sleep still reading its snapshot must not destroy this window
  createSlot(n, { focus: true, restore: true });
  broadcast();
}

async function setMobile(n, on) {
  const st = slotState(n);
  const s = slots.get(n);
  const want = !!on;
  if (s && s.win && !s.win.isDestroyed()) {
    let live = null;
    try {
      // the game's own switch (js/mobile.js NC.Mobile.set): live, no reload; it also keeps nightcamp.touch.v1
      live = await withTimeout(s.win.webContents.executeJavaScript(
        `(() => {
          const M = window.NC && NC.Mobile;
          if (M && M.set) { M.set(${want ? '"on"' : '"off"'}); return !!M.on; }
          try { localStorage.setItem("nightcamp.touch.v1", ${want ? '"on"' : '"off"'}); } catch (e) {}
          return null;
        })()`, false), 4000);
      log("slot.mobile.live", { slot: n, on: want, result: live });
    } catch (e) {
      // the game did not switch: leave the card showing what the game really has
      warn("slot.mobile.write.failed", { slot: n, error: String(e && e.message) });
      broadcast();
      return false;
    }
    if (live !== null && live !== want) {
      warn("slot.mobile.mismatch", { slot: n, on: want, live: live });
      broadcast();
      return false;
    }
    s.mobile = want;
  }
  st.mobile = want;
  st.mobileSet = true;
  st.restPref = null; // the owner's own choice replaces a parked power-save pref
  if (s) s.restPrevPref = null;
  saveState();
  log("slot.mobile", { slot: n, on: want });
  broadcast();
  return true;
}

// the game's own "พักจอ" (js/powersave.js NC.PowerSave): a black screen, drawing stops,
// keeprun still steps the world and AUTO, the server never hears of it. Mobile HUD only.
async function setPowerSave(n, on) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return { ok: false, why: "closed" };
  if (s.psaveBusy) return { ok: false, why: "busy" };
  s.psaveBusy = true;
  const wc = s.win.webContents;
  try {
    if (on) {
      if (s.status && s.status.psave) return { ok: true, result: "already" };
      // remember the preference the player had ("on"/"off"/"auto"), force mobile for the game's
      // power-save, then enter; a failed enter puts the preference back
      const pref = String(await withTimeout(wc.executeJavaScript(
        `(() => { const M = window.NC && NC.Mobile; return M ? (M.pref ? M.pref() : (M.on ? "on" : "auto")) : "auto"; })()`, true), 3000) || "auto");
      s.restPrevPref = pref;
      slotState(n).restPref = pref;
      saveState();
      let entered = false;
      try {
        if (pref !== "on") {
          await withTimeout(wc.executeJavaScript(
            `(() => { const M = window.NC && NC.Mobile; if (M && M.set) { M.set("on"); return true; } return false; })()`, true), 3000);
          await new Promise((r) => setTimeout(r, 150)); // the resize the game's HUD switch fires
        }
        const r = await withTimeout(wc.executeJavaScript(
          `(() => { const P = window.NC && NC.PowerSave; if (!P) return "unsupported"; return P.enter(); })()`, true), 4000);
        entered = r === true;
      } catch (e) {
        entered = false;
      }
      if (!entered) {
        if (pref !== "on") {
          try {
            await withTimeout(wc.executeJavaScript(
              `(() => { const M = window.NC && NC.Mobile; if (M && M.set) M.set(${JSON.stringify(pref)}); return true; })()`, true), 3000);
          } catch { /* the next boot restores it from state */ }
        }
        s.restPrevPref = null;
        slotState(n).restPref = null;
        saveState();
      }
      log("slot.psave", { slot: n, on: true, prefBefore: pref, entered: entered });
      broadcast();
      return { ok: entered, result: entered };
    }
    const r = await withTimeout(wc.executeJavaScript(
      `(() => { const P = window.NC && NC.PowerSave; if (!P) return "unsupported"; const was = P.exit(); return { exited: was === true, on: !!P.on }; })()`, true), 4000);
    const backPref = s.restPrevPref || slotState(n).restPref;
    let restored = true;
    if (backPref && backPref !== "on") {
      try {
        await withTimeout(wc.executeJavaScript(
          `(() => { const M = window.NC && NC.Mobile; if (M && M.set) M.set(${JSON.stringify(String(backPref))}); return true; })()`, true), 3000);
      } catch { restored = false; }
    }
    if (restored) {
      s.restPrevPref = null;
      slotState(n).restPref = null;
      saveState();
    }
    // the real result: the game left the black screen, not just "the call did not throw"
    const ok = !!(r && r.exited && !r.on && restored);
    log("slot.psave", { slot: n, on: false, prefBack: backPref || "", restored: restored, result: r });
    broadcast();
    return { ok: ok };
  } catch (e) {
    warn("slot.psave.failed", { slot: n, error: String(e && e.message) });
    return { ok: false, why: String(e && e.message) };
  } finally {
    s.psaveBusy = false;
  }
}

// the game's own quality preset (ESC > ตั้งค่า > คุณภาพภาพ): auto / high / mid / low
async function setGfx(n, mode) {
  const modes = ["auto", "high", "mid", "low"];
  if (!modes.includes(mode)) return false;
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return false;
  let ok = false;
  try {
    const r = await withTimeout(s.win.webContents.executeJavaScript(
      `(() => {
        const G = window.NC && NC.Gfx;
        if (!G || !G.set) return "unsupported";
        G.set("mode", ${JSON.stringify(mode)});
        return (G.S && G.S.mode) || "ok";
      })()`, true), 4000);
    ok = r === mode || r === "ok";
    log("slot.gfx", { slot: n, mode, result: r });
  } catch (e) { warn("slot.gfx.failed", { slot: n, error: String(e && e.message) }); }
  broadcast();
  return ok;
}

// "ลืมบัญชี": the game's own sign-out (online/conn.js O.logout) — the saved way in
// is dropped and the sign-in form comes back, ready for another account.
async function logoutSlot(n) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return { ok: false };
  try {
    const r = await withTimeout(s.win.webContents.executeJavaScript(
      `(async () => {
        const O = window.NC && NC.Online;
        if (!O || !O.logout) return "unsupported";
        try { await O.logout(); return "ok"; } catch (e) { return "fail: " + (e && e.message); }
      })()`, true), 8000);
    log("slot.logout", { slot: n, result: r });
    broadcast();
    return { ok: r === "ok", result: r };
  } catch (e) {
    warn("slot.logout.failed", { slot: n, error: String(e && e.message) });
    return { ok: false, why: String(e && e.message) };
  }
}

// ---------------------------------------------------------------- auto-login (the game's own form)
// The password is decrypted in this process (DPAPI) for one fill and never logged. The flow is
// the lobby's own (work/nc/cas a3d02b3807d2.js): .cs-login — or .cs-mail-login in a testers'
// key door — opens .cs-loginbox > form.cs-form, .cs-user/.cs-pass are the fields and .cs-ok
// submits through the page's onsubmit (submit() -> O.loginUsername). Nothing is bypassed: a bot
// check is reported, a legal tick is never made on the player's behalf, the key door is not fed.
const AUTOLOGIN_CHECK_JS = `(() => {
  const q = (s) => document.querySelector(s);
  const shown = (el) => !!el && el.getClientRects().length > 0;
  const box = q(".cs-loginbox");
  const err = q(".cs-loginbox .cs-form .cs-err");
  return {
    form: shown(box),
    err: shown(err) ? String(err.textContent || "").trim().length : 0,
    captcha: shown(q(".ncc-root"))
  };
})()`;

function autoLoginScript(user, pass) {
  const U = JSON.stringify(String(user || ""));
  const P = JSON.stringify(String(pass || ""));
  return `(() => {
    const q = (s) => document.querySelector(s);
    const shown = (el) => !!el && el.getClientRects().length > 0;
    const txt = (el) => el ? String(el.textContent || "").replace(/\\s+/g, " ").trim() : "";
    const root = q(".cs-root");
    const game = window.NC && window.NC.game;
    // in the world the char-select root is gone and the game has a player; the intro overlay
    // can still be "shown" there (it keeps class out), so it is not part of this test
    const inGame = !shown(root) && !!(game && game.player);
    const acct = q(".cs-acct"), name = q(".cs-acct .cs-acct-name");
    const acctText = acct && !acct.hidden && shown(acct) ? txt(name) : "";
    const signedOut = /ยังไม่ได้เข้าสู่ระบบ|Not signed in/.test(acctText);
    const loginBtn = q(".cs-login");
    const keyDoor = shown(q(".cs-keybox")) || !!(root && root.classList.contains("keyed"));
    if (inGame || (!!acctText && !signedOut && !shown(loginBtn) && !keyDoor)) return { ok: false, why: "already" };
    // a real bot challenge only; the reCAPTCHA badge is on every page once the game loads its
    // script, so it is not a reason to refuse. Never touched either way.
    const captcha = !!q('iframe[src*="recaptcha/api2/bframe"]') ||
      !!q('iframe[src*="hcaptcha"][title*="challenge"]') ||
      !!q('iframe[src*="challenges.cloudflare.com"][title*="challenge"]') ||
      shown(q(".ncc-root"));
    if (captcha) return { ok: false, why: "captcha" };
    let box = q(".cs-loginbox");
    let form = box && box.querySelector(".cs-form");
    const loginMode = () => !!(form && shown(box) && shown(form.querySelector(".cs-user")) && shown(form.querySelector(".cs-pass")) &&
      !shown(form.querySelector(".cs-invite")) && !shown(form.querySelector(".cs-code")));
    if (!loginMode()) {
      if (form && shown(box)) { const x = form.querySelector(".cs-cancel"); if (x) x.click(); }
      const mail = q(".cs-key-mail .cs-mail-login");
      const opener = shown(mail) ? mail : (shown(loginBtn) ? loginBtn : null);
      if (!opener) return { ok: false, why: keyDoor ? "keydoor" : "noform" };
      opener.click();
      box = q(".cs-loginbox");
      form = box && box.querySelector(".cs-form");
    }
    if (!form || !shown(box)) return { ok: false, why: "noform" };
    const userEl = form.querySelector(".cs-user"), passEl = form.querySelector(".cs-pass");
    if (!shown(userEl) || !shown(passEl)) return { ok: false, why: "noform" };
    const termsRow = form.querySelector(".cs-terms-row"), termsOk = form.querySelector(".cs-terms-ok");
    if (shown(termsRow) && !(termsOk && termsOk.checked)) return { ok: false, why: "terms" };
    const setVal = (el, v) => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      set.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    setVal(userEl, ${U});
    setVal(passEl, ${P});
    const go = form.querySelector(".cs-ok");
    if (go) {
      if (go.disabled) return { ok: false, why: "busy" }; // the game's own once() is still running
      go.click();
    } else if (typeof form.requestSubmit === "function") form.requestSubmit();
    else form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    return { ok: true, submitted: true };
  })()`;
}

async function autoLogin(n) {
  const result = (ok, why) => ({ ok: !!ok, why: ok ? "" : String(why || ""), state: snapshot() });
  const s = slots.get(n);
  if (s && s.autologinBusy) return result(false, "busy");
  if (!s || !s.win || s.win.isDestroyed()) { log("slot.autologin", { slot: n, ok: false, why: "closed" }); return result(false, "closed"); }
  const c = credsCache[n];
  if (!c || !c.user || !c.pass) { log("slot.autologin", { slot: n, ok: false, why: "nocreds" }); return result(false, "nocreds"); }
  let pass = "";
  try {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("no-dpapi");
    pass = safeStorage.decryptString(Buffer.from(String(c.pass), "base64"));
  } catch { log("slot.autologin", { slot: n, ok: false, why: "nocreds" }); return result(false, "nocreds"); }
  if (!pass) { log("slot.autologin", { slot: n, ok: false, why: "nocreds" }); return result(false, "nocreds"); }
  s.autologinBusy = true;
  let ok = false, why = "";
  try {
    let r = null;
    try {
      r = await withTimeout(s.win.webContents.executeJavaScript(autoLoginScript(c.user, pass), false), 8000);
    } catch { r = null; }
    if (!r || typeof r !== "object") why = "page";
    else if (!r.ok) why = String(r.why || "").replace(/[^a-z]/g, "").slice(0, 16) || "page"; // page text never reaches the log
    else if (r.submitted) {
      // the game's submit is async (O.loginUsername); give it the same ~1.5 s the contract asks
      await new Promise((res) => setTimeout(res, 1500));
      const chk = await withTimeout(s.win.webContents.executeJavaScript(AUTOLOGIN_CHECK_JS, false), 4000).catch(() => null);
      if (chk && chk.captcha) why = "captcha"; // the game's own bot check opened after the press
      else if (chk && chk.form && chk.err) why = "refused";
      else ok = true;
    } else ok = true;
  } finally {
    s.autologinBusy = false;
    s.nextAt = 0; // the next poll reads the new screen at once
    log("slot.autologin", { slot: n, ok: ok, why: ok ? "" : why }); // slot + result only, never the password
    broadcast();
  }
  return result(ok, why);
}

// "ตั้งค่า AUTO": opens the game's own AUTO settings window (repair at the blacksmith,
// selling round, potion refill) so every option is the game's, not a copy of it.
async function openAutoSet(n) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return false;
  focusSlot(n);
  let ok = false;
  try {
    const r = await withTimeout(s.win.webContents.executeJavaScript(
      `(() => {
        const A = window.NC && NC.Auto;
        const g = window.NC && NC.game;
        if (!A || !A.openSet || !g) return "unsupported";
        A.openSet(g);
        return "ok";
      })()`, true), 4000);
    ok = r === "ok";
    log("slot.autoset.open", { slot: n, result: r });
  } catch (e) { warn("slot.autoset.failed", { slot: n, error: String(e && e.message) }); }
  broadcast();
  return ok;
}

// ---- the AUTO switch and the emergency drink (the support mode's own potion step
// only runs while the friend stands still; on a follow/warp walk it never drinks) ----
// "กันตัว": while the followed friend is on another map, the support switches to farm
// mode so it fights back instead of standing still; it returns to support when the
// friend is back on its map. Only a support slot, only when the owner turned it on.
async function applyMode(n, mode) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return false;
  try {
    const r = await withTimeout(s.win.webContents.executeJavaScript(
      `(() => {
        const A = window.NC && NC.Auto, S = A && A.set;
        if (!S) return "unsupported";
        S.mode = ${JSON.stringify(mode)};
        if (A.saveSet) A.saveSet();
        return S.mode;
      })()`, true), 4000);
    log("slot.defend.mode", { slot: n, mode, result: r });
    return r === mode;
  } catch (e) {
    warn("slot.defend.failed", { slot: n, error: String(e && e.message) });
    return false;
  }
}

function setDefend(n, on) {
  const st = slotState(n);
  st.defend = !!on;
  st.defendPaused = false;
  if (on) st.pendingSupport = false; // turning it back on cancels a queued restore
  saveState();
  log("slot.defend", { slot: n, on: !!on });
  if (!on && st.defendOn) {
    st.defendOn = false;
    const s = slots.get(n);
    if (s && s.win && !s.win.isDestroyed()) applyMode(n, "support");
    else st.pendingSupport = true; // the next open puts the game back in support mode
    saveState();
  }
  broadcast();
}

function maybeDefend(s) {
  const st = slotState(s.n);
  const h = s.status && s.status.hero;
  const a = h && h.autoSet;
  // the owner turned it off: drop our memory, nothing else
  if (!st.defend) { if (st.defendOn) { st.defendOn = false; saveState(); } return; }
  // a transient drop (reconnecting/syncing/channel) must NOT clear the switch: keep it for the next tick
  if (!a || s.status.kind !== "game" || !s.status.online) return;
  const party = a.party || [];
  if (!party.length) return;
  const target = (a.supLock && party.find((p) => p.key === a.supLock)) || party.find((p) => p.leader) || null;
  if (!target || !target.map) return;
  const away = target.map !== (s.status.mapId || "");
  // our switch is active only while the game is in farm mode; anything else is the owner's choice
  if (st.defendOn && a.mode !== "farm") { st.defendOn = false; st.defendPaused = true; }
  if (!away) st.defendPaused = false;
  if (!st.defendOn && a.mode !== "support") return; // the owner farms by hand: leave it alone
  if (st.defendPaused) return; // the owner picked support by hand while the friend is away
  if (st.defendBusy) return;
  if (away === !!st.defendOn) return;
  st.defendBusy = true;
  const mode = away ? "farm" : "support";
  applyMode(s.n, mode).then((ok) => {
    if (!ok) return;
    st.defendOn = away;
    saveState();
    log("slot.defend.switch", { slot: s.n, mode: mode, friend: target.name, map: target.map });
  }).finally(() => { st.defendBusy = false; });
}

function setLogging(on) {
  const next = !!on;
  if (!next && state.logging) log("log.off", {});
  state.logging = next;
  saveState();
  if (next) log("log.on", {});
  broadcast();
}

async function setAuto(n, on) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return false;
  let ok = false;
  try {
    const r = await withTimeout(s.win.webContents.executeJavaScript(
      `(() => {
        const A = window.NC && NC.Auto, g = window.NC && NC.game;
        if (!A || !g || typeof A.toggle !== "function") return "unsupported";
        if (!!A.on === ${on ? "true" : "false"}) return "already";
        if (typeof A.byHand === "function") A.byHand(g);
        else A.toggle(g);
        return !!A.on;
      })()`, true), 4000);
    ok = r === true || r === "already";
    log("slot.auto", { slot: n, on: !!on, result: r });
  } catch (e) { warn("slot.auto.failed", { slot: n, error: String(e && e.message) }); }
  broadcast();
  return ok;
}

function setSafety(n, on) {
  const st = slotState(n);
  st.safety = !!on;
  saveState();
  log("slot.safety", { slot: n, on: !!on });
  broadcast();
}

// AUTO's mode, support target and the farm/timer switches — all of them the game's own SET
async function setAutoCfg(n, cfg) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed() || !cfg || typeof cfg !== "object") return;
  const patch = {};
  if (cfg.mode === "support" || cfg.mode === "farm") patch.mode = cfg.mode;
  if (typeof cfg.supFight === "boolean") patch.supFight = cfg.supFight;
  if (typeof cfg.supLock === "string") patch.supLock = cfg.supLock.slice(0, 80);
  if (cfg.farm && typeof cfg.farm === "object") {
    const f = cfg.farm, out = {};
    for (const k of ["boss", "loot", "rest", "flee", "retaliate", "share", "group", "skills", "skillOnly", "rise"]) if (typeof f[k] === "boolean") out[k] = f[k];
    if (f.range === "map" || f.range === "near") out.range = f.range;
    if (Number.isFinite(f.radius)) out.radius = Math.max(200, Math.min(2000, Math.round(f.radius / 100) * 100));
    if (f.lootWhen === "fight" || f.lootWhen === "near") out.lootWhen = f.lootWhen;
    if (Number.isFinite(f.hpPot) && f.hpPot >= 0 && f.hpPot <= 1) out.hpPot = Math.round(f.hpPot * 20) / 20;
    if (Number.isFinite(f.spPot) && f.spPot >= 0 && f.spPot <= 1) out.spPot = Math.round(f.spPot * 20) / 20;
    if (Object.keys(out).length) patch.farm = out;
  }
  if (cfg.stop && typeof cfg.stop === "object") {
    const st = cfg.stop, out = {};
    if (typeof st.on === "boolean") out.on = st.on;
    if (st.mode === "after" || st.mode === "at") out.mode = st.mode;
    if ([0.5, 1, 1.5, 2, 3, 4, 6, 8, 12].includes(st.hours)) out.hours = st.hours;
    if (Number.isFinite(st.at)) out.at = Math.max(0, Math.min(1425, Math.round(st.at / 15) * 15));
    if (st.end === "camp" || st.end === "here") out.end = st.end;
    if (Object.keys(out).length) patch.stop = out;
  }
  if (cfg.hop && typeof cfg.hop === "object") {
    const h = cfg.hop, out = {};
    if (typeof h.on === "boolean") out.on = h.on;
    if ([1, 2, 3, 4].includes(h.n)) out.n = h.n;
    if (Object.keys(out).length) patch.hop = out;
  }
  if (cfg.low && typeof cfg.low === "object") {
    const l = cfg.low, out = {};
    if (typeof l.on === "boolean") out.on = l.on;
    if ([0.1, 0.15, 0.2, 0.25, 0.3, 0.4].includes(l.at)) out.at = l.at;
    if (Object.keys(out).length) patch.low = out;
  }
  if (cfg.fall && typeof cfg.fall === "object" && [0, 15, 30, 60].includes(cfg.fall.again)) patch.fall = { again: cfg.fall.again };
  if (cfg.tix && typeof cfg.tix === "object") {
    const t = cfg.tix, out = {};
    for (const k of ["exp", "job", "drop"]) if (typeof t[k] === "boolean") out[k] = t[k];
    if (Object.keys(out).length) patch.tix = out;
  }
  if (cfg.sup && typeof cfg.sup === "object") {
    const p = cfg.sup, out = {};
    if (["close", "mid", "far"].includes(p.dist)) out.dist = p.dist;
    if ([0.5, 0.7, 0.9].includes(p.heal)) out.heal = p.heal;
    if (typeof p.warp === "boolean") out.warp = p.warp;
    if (typeof p.pay === "boolean") out.pay = p.pay;
    if (Object.keys(out).length) patch.sup = out;
  }
  if (!Object.keys(patch).length) return true;
  try {
    const r = await withTimeout(s.win.webContents.executeJavaScript(
      `(() => {
        const A = window.NC && NC.Auto, S = A && A.set;
        if (!S) return "unsupported";
        const g = window.NC && NC.game;
        const hasCfg = !!(window.NC.AutoPremium && window.NC.AutoPremium.cfg);
        if (hasCfg && (!g || !g.player || !g.player.name)) return "noplayer";
        const P = ${JSON.stringify(patch)};
        if (P.mode) S.mode = P.mode;
        if (typeof P.supFight === "boolean") S.supFight = P.supFight;
        if (typeof P.supLock === "string") S.supLock = P.supLock;
        if (P.farm) {
          for (const k in P.farm) if (k !== "range" && k !== "radius") S[k] = P.farm[k];
          if (P.farm.range || P.farm.radius != null) {
            const mode = P.farm.range || S.range, rad = P.farm.radius != null ? P.farm.radius : S.radius;
            if (A.setRange && (mode !== S.range || rad !== S.radius)) A.setRange(NC.game, mode, rad);
            else { S.range = mode; S.radius = rad; }
          }
        }
        if (P.sup) {
          if (P.sup.dist) S.supDist = P.sup.dist;
          if (P.sup.heal != null) S.supHeal = P.sup.heal;
          if (typeof P.sup.warp === "boolean") S.supWarp = P.sup.warp;
          if (typeof P.sup.pay === "boolean") S.supPay = P.sup.pay;
        }
        if (A.saveSet) A.saveSet();
        const AP = window.NC && NC.AutoPremium;
        if (P.stop || P.hop || P.low || P.fall || P.tix) {
          if (!AP || !AP.cfg || !AP.put) return "unsupported";
        }
        if (AP && AP.cfg && AP.put) {
          const C = AP.cfg();
          if (C) {
            if (P.stop) C.stop = Object.assign({ on: false, mode: "after", hours: 2, at: 360, end: "camp" }, C.stop, P.stop);
            if (P.hop) C.hop = Object.assign({ on: false, n: 2 }, C.hop, P.hop);
            if (P.low) C.low = Object.assign({ on: false, at: 0.2 }, C.low, P.low);
            if (P.fall) C.fall = Object.assign({ on: true, again: 0 }, C.fall, P.fall);
            if (P.tix) C.tix = Object.assign({ exp: false, job: false, drop: false }, C.tix, P.tix);
            AP.put(C);
          }
        }
        return "ok";
      })()`, true), 5000);
    log("slot.autocfg", { slot: n, cfg: patch, result: r });
    return r === "ok";
  } catch (e) { warn("slot.autocfg.failed", { slot: n, error: String(e && e.message) }); return false; }
}

function maybeSafety(s) {
  const st = slotState(s.n);
  if (!st.safety) return;
  if (!s.win || s.win.isDestroyed() || s.win.webContents.isDestroyed()) return;
  const h = s.status && s.status.hero;
  if (!h || s.status.kind !== "game" || !s.status.online || h.dead || h.sit) return;
  const now = Date.now();
  if (now - (s.lastDrink || 0) < 2600) return;
  if (now - (s.lastTry || 0) < 1800) return;
  if (s.safetyBusy) return;
  const red = h.potTotal ? h.potTotal.red | 0 : 0;
  const blue = h.potTotal ? h.potTotal.blue | 0 : 0;
  let color = "";
  if (h.hpPct <= 40 && red > 0) color = "red";
  else if (h.spPct <= 20 && blue > 0) color = "blue";
  if (!color) return;
  s.lastTry = now;
  s.safetyBusy = true;
  withTimeout(s.win.webContents.executeJavaScript(
    `(() => {
      const NC = window.NC;
      if (!NC || !NC.drinkPotion) return false;
      return !!NC.drinkPotion(NC.game, NC.game.player, ${JSON.stringify(color)});
    })()`, true), 4000)
    .then((ok) => {
      if (ok) {
        s.lastDrink = Date.now();
        log("slot.safety.drink", { slot: s.n, color: color, hp: h.hpPct, sp: h.spPct });
      }
    })
    .catch(() => { /* the next probe tries again */ })
    .finally(() => { s.safetyBusy = false; });
}

// the AUTO sell round's settings (weight line, repair, potion refill, what gear may go)
const GEAR_GROUPS = ["weapon", "hat", "top", "pants", "cape", "shield", "acc", "glasses"];
const GEAR_VALUES = ["", "common", "rare", "epic"];
async function setSellCfg(n, p) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed() || !p || typeof p !== "object") return;
  const patch = {};
  if (typeof p.on === "boolean") patch.on = p.on;
  if (Number.isFinite(p.at)) {
    const atPct = p.at > 0 && p.at <= 1 ? p.at * 100 : p.at; // the panel sends a fraction, the old form a percent
    patch.at = Math.max(40, Math.min(90, Math.round(atPct / 5) * 5)) / 100;
  }
  if (typeof p.atCamp === "boolean") patch.atCamp = p.atCamp;
  if (typeof p.fix === "boolean") patch.fix = p.fix;
  if (Number.isFinite(p.fixAt)) {
    const fp = p.fixAt > 0 && p.fixAt <= 1 ? p.fixAt * 100 : p.fixAt;
    if ([10, 20, 30, 50].includes(Math.round(fp))) patch.fixAt = Math.round(fp) / 100;
  }
  if (typeof p.keepLuck === "boolean") patch.keepLuck = p.keepLuck;
  if (typeof p.matAuto === "boolean") patch.matAuto = p.matAuto;
  if ([0, 5, 10, 20, 50, 100, 200, 500, 1000].includes(p.matPrice)) patch.matPrice = p.matPrice;
  // the game turns matAuto off whenever a price line or per-material rules are set; asking for
  // both in one patch would come back changed and read like a failed save
  if (patch.matAuto === true && patch.matPrice > 0) delete patch.matAuto;
  if (typeof p.buy === "boolean") patch.buy = p.buy;
  if (Number.isFinite(p.red)) patch.red = Math.max(0, Math.min(300, Math.round(p.red / 10) * 10));
  if (Number.isFinite(p.blue)) patch.blue = Math.max(0, Math.min(300, Math.round(p.blue / 10) * 10));
  if (["auto", "s", "m", "l"].includes(p.redSize)) patch.redSize = p.redSize;
  if (["auto", "s", "m", "l"].includes(p.blueSize)) patch.blueSize = p.blueSize;
  if (p.gearBy && typeof p.gearBy === "object") {
    patch.gearBy = {};
    for (const g of GEAR_GROUPS) if (GEAR_VALUES.includes(p.gearBy[g])) patch.gearBy[g] = p.gearBy[g];
  }
  if (!Object.keys(patch).length) return;
  try {
    const r = await withTimeout(s.win.webContents.executeJavaScript(
      `(() => {
        const AP = window.NC && NC.AutoPremium;
        const g = window.NC && NC.game;
        if (!g || !g.player || !g.player.name) return "noplayer";
        const C = AP && AP.cfg ? AP.cfg() : null;
        if (!C || !C.sell) return "unsupported";
        const P = ${JSON.stringify(patch)};
        for (const k in P) if (k !== "gearBy") C.sell[k] = P[k];
        if (P.gearBy) C.sell.gearBy = Object.assign({}, C.sell.gearBy, P.gearBy);
        AP.put(C);
        // the game re-derives matAuto from matPrice/mats: return what it kept, not what we asked
        const A = AP.cfg ? AP.cfg() : null;
        return { on: !!C.sell.on, at: C.sell.at, matAuto: A && A.sell ? !!A.sell.matAuto : null };
      })()`, true), 5000);
    log("slot.sellcfg", { slot: n, patch: patch, result: r });
    if (!r || typeof r !== "object") return false;
    // a tick the game drops (a price line or per-material rules) is logged, but the rest saved
    if (patch.matAuto != null && r.matAuto != null && r.matAuto !== patch.matAuto) {
      warn("slot.sellcfg.matAuto", { slot: n, asked: patch.matAuto, kept: r.matAuto });
    }
    return true;
  } catch (e) { warn("slot.sellcfg.failed", { slot: n, error: String(e && e.message) }); return false; }
}

// "บีบแรม": EmptyWorkingSet on the slot's renderer. The Task Manager number drops
// (pages move to standby/pagefile) but the commit stays; the game may stutter when
// it touches them again. Manual only, never automatic.
function memOfPid(pid) {
  try {
    const m = app.getAppMetrics().find((x) => x.pid === pid);
    return m ? Math.round(((m.memory && m.memory.workingSetSize) || 0) / 1024) : 0;
  } catch { return 0; }
}

async function trimSlot(n) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return false;
  if (s.trimBusy) return false;
  s.trimBusy = true;
  let pid = 0;
  try { pid = s.win.webContents.getOSProcessId(); } catch { pid = 0; }
  if (!pid) { s.trimBusy = false; return false; }
  const before = memOfPid(pid);
  const script = `Add-Type -Name W -Namespace N -MemberDefinition '[DllImport("psapi.dll")] public static extern bool EmptyWorkingSet(IntPtr h);'; $p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { [void][N.W]::EmptyWorkingSet($p.Handle) }`;
  try {
    await new Promise((resolve, reject) => execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, timeout: 8000 },
      (e) => (e ? reject(e) : resolve())
    ));
  } catch (e) {
    warn("slot.trim.failed", { slot: n, error: String(e && e.message) });
    s.trimBusy = false;
    return false;
  }
  const after = memOfPid(pid);
  log("slot.trim", { slot: n, before: before, after: after });
  s.trimBusy = false;
  broadcast();
  return true;
}

function snapshot() {
  const list = [];
  const mem = new Map();
  let totalMem = 0;
  try {
    for (const m of app.getAppMetrics()) {
      const mb = Math.round(((m.memory && m.memory.workingSetSize) || 0) / 1024);
      if (m.pid) mem.set(m.pid, mb);
      totalMem += mb;
    }
  } catch { /* metrics unavailable */ }
  for (let n = 1; n <= MAX_SLOTS; n++) {
    const s = slots.get(n);
    const st = slotState(n);
    let pid = 0;
    try { pid = s && s.win && !s.win.isDestroyed() ? s.win.webContents.getOSProcessId() : 0; } catch { pid = 0; }
    list.push({
      n,
      open: !!(s && s.win && !s.win.isDestroyed()),
      parked: !!(s && s.parked),
      mobile: !!st.mobile,
      asleep: !!st.asleep,
      safety: !!st.safety,
      defend: !!st.defend,
      defendOn: !!st.defendOn,
      savedUser: (credsCache[n] && credsCache[n].user) || "",
      memMB: (pid && mem.get(pid)) || 0,
      status: (s && s.status) || { kind: st.asleep ? "asleep" : "closed" },
    });
  }
  if (process.env.NC_FIXTURE === "1") fixture(list);
  return { app: { version: app.getVersion(), maxSlots: MAX_SLOTS, gameUrl: GAME_URL, logDir, memMB: totalMem, logging: !!state.logging, notify: state.notify !== false }, slots: list };
}

// A demo card for UI work without a login (NC_FIXTURE=1). Never runs in the shipped path.
function fixture(list) {
  const svg = (c, ch) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="12" fill="${c}"/><text x="32" y="43" font-size="30" text-anchor="middle" fill="#fff" font-family="sans-serif">${ch}</text></svg>`);
  const icons = [["#b45309", "Q"], ["#1d4ed8", "E"], ["#7c3aed", "R"], ["#b91c1c", "F"], ["#047857", "3"], ["#0e7490", "4"], ["#a16207", "5"], ["#9d174d", "6"]];
  const first = list[0];
  if (!first) return;
  first.open = true;
  first.parked = false;
  first.mobile = true;
  first.asleep = false;
  first.memMB = 1218;
  first.safety = true;
  first.status = {
    kind: "game", account: "demo@nightcamp.app", map: "ค่ายกลางป่า", online: true, badgeBad: false, badge: "",
    mobileOn: true, psave: false, gfx: "mid",
    hero: {
      name: "Apophis", job: "อัศวิน", lv: 86, jobLv: 40, hp: 12345, maxHp: 14320, sp: 800, maxSp: 900,
      hpPct: 86.2, spPct: 88.9, xpPct: 55.7, xpText: "55.73%", jxpText: "12.4%", coins: "1,234,567",
      auto: true, dead: false, sit: false, ch: "3", rtt: 41, pots: { red: 12, blue: 7 },
      autoSet: {
        on: true, fix: true, fixAt: 20, buy: true, red: 50, blue: 30, atCamp: false,
        mode: "support", supFight: true, supLock: "p2", supportJob: true,
        party: [{ key: "p1", name: "Apophis", leader: true }, { key: "p2", name: "Mika", leader: false }],
        sell: {
          on: true, at: 0.65, atCamp: false, fix: true, fixAt: 0.2, keepLuck: false, matAuto: true, matPrice: 50,
          buy: true, red: 50, blue: 30, redSize: "auto", blueSize: "auto",
          gearBy: { weapon: "common", hat: "common", top: "", pants: "", cape: "", shield: "", acc: "", glasses: "" },
        },
        rules: {
          sellAt: { min: 0.4, max: 0.9, step: 0.05 }, fixAt: [0.1, 0.2, 0.3, 0.5], potSize: ["auto", "s", "m", "l"],
          potMax: 300, potStepN: 10, priceSteps: [0, 5, 10, 20, 50, 100, 200, 500, 1000],
          groups: [["weapon", "อาวุธ"], ["hat", "หมวก"], ["top", "เสื้อ"], ["pants", "กางเกง / รองเท้า"], ["cape", "ผ้าคลุม"], ["shield", "โล่"], ["acc", "เครื่องประดับ"], ["glasses", "แว่น"]],
          sellGear: ["", "common", "rare", "epic"],
        },
        farm: { boss: false, loot: true, rest: false, flee: true, retaliate: true, share: true, group: true, skills: true, skillOnly: false, rise: true, range: "map", radius: 1300, lootWhen: "fight", hpPot: 0.5, spPot: 0.2 },
        stop: { on: false, mode: "after", hours: 2, at: 360, end: "camp" },
        hop: { on: false, n: 2 },
        low: { on: false, at: 0.2 },
        fall: { again: 0 },
        tix: { exp: false, job: false, drop: false },
        sup: { dist: "mid", heal: 0.7, warp: true, pay: false },
      },
      weight: { w: 3120, cap: 4200, pct: 74, band: 1, note: "HP/SP ไม่ฟื้นเอง" },
      dur: [{ slot: "weapon", v: 12 }, { slot: "top", v: 64 }],
      skills: icons.map(([c, k], i) => ({ k: k.toLowerCase(), name: "สกิล " + k, icon: svg(c, k), cd: i === 2 ? 4 : 0, cdText: i === 2 ? "4.2" : "", lv: "Lv" + (i + 1), empty: false, ult: i === 3 })),
      bottles: [
        { n: 1, name: "ยาแดง", icon: svg("#b91c1c", "1"), count: 12 },
        { n: 2, name: "ยาฟ้า", icon: svg("#1d4ed8", "2"), count: 7 },
        { n: 3, name: "ช่องลัด", icon: svg("#374151", "9"), count: 0 },
        { n: 4, name: "ช่องลัด", icon: svg("#374151", "0"), count: 0 },
      ],
      buffs: [
        { k: "meal", kind: "food", icon: svg("#a16207", "F"), t: "12m", title: "อาหาร" },
        { k: "bless", kind: "skill", icon: svg("#7c3aed", "B"), t: "8m", title: "พร" },
        { k: "pot", kind: "pot", icon: svg("#047857", "P"), t: "3m", title: "ยาบัฟ" },
      ],
    },
  };
  const second = list[1];
  if (second) {
    second.open = false;
    second.asleep = true;
    second.status = { kind: "asleep", account: "alt@nightcamp.app", hero: { name: "Apophis II", lv: 42 } };
  }
}

function broadcast() {
  if (managerWin && !managerWin.isDestroyed()) managerWin.webContents.send("nc:update", snapshot());
}

// ---------------------------------------------------------------- manager window

function createManager() {
  const b = state.manager || {};
  managerWin = new BrowserWindow({
    ...fitBounds(b.x, b.y, Number(b.w) || 1120, Number(b.h) || 800),
    minWidth: 860, minHeight: 560,
    title: "Night Camp Monitor",
    backgroundColor: "#121020",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "manager-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });
  // the manager window must never navigate away or open a popup: its preload can decrypt the
  // saved password (nc:creds/get), so a remote document that inherited window.nc would get it
  managerWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) { shell.openExternal(url); log("link.external", { from: "manager", url: String(url).slice(0, 200) }); }
    return { action: "deny" };
  });
  managerWin.webContents.on("will-navigate", (e, url) => {
    e.preventDefault();
    if (/^https?:/i.test(url)) { shell.openExternal(url); log("link.external", { from: "manager", url: String(url).slice(0, 200) }); }
    else log("manager.nav.denied", { url: String(url || "").slice(0, 200) });
  });
  managerWin.loadFile(path.join(__dirname, "manager", "index.html"));
  managerWin.once("ready-to-show", () => {
    managerWin.show();
    log("manager.ready", { shot: !!process.env.NC_SHOT });
    if (process.env.NC_SHOT) {
      setTimeout(async () => {
        try {
          if (process.env.NC_SHOT_MODAL) {
            const act = process.env.NC_SHOT_MODAL === "auto" ? "autocfg" : process.env.NC_SHOT_MODAL === "creds" ? "creds" : "sell";
            await managerWin.webContents.executeJavaScript(
              `(() => { const b = document.querySelector('[data-act="${act}"]'); if (b) b.click(); })()`, true);
            await new Promise((r) => setTimeout(r, 400));
          }
          const img = await managerWin.webContents.capturePage();
          fs.writeFileSync(process.env.NC_SHOT, img.toPNG());
          log("dev.shot", { file: process.env.NC_SHOT });
        } catch (e) { logErr("dev.shot.failed", { error: String(e && e.message) }); }
      }, Number(process.env.NC_SHOT_DELAY) || 1800);
    }
  });
  const saveBounds = () => { const r = managerWin.getNormalBounds(); state.manager = { x: r.x, y: r.y, w: r.width, h: r.height }; saveState(); };
  managerWin.on("move", saveBounds);
  managerWin.on("resize", saveBounds);
  managerWin.on("close", () => { if (!quitting) { quitting = true; app.quit(); } });
  managerWin.on("closed", () => { managerWin = null; });
  log("manager.open", {});
}

// ---------------------------------------------------------------- app lifecycle

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (managerWin && !managerWin.isDestroyed()) {
      if (managerWin.isMinimized()) managerWin.restore();
      managerWin.show();
      managerWin.focus();
    }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    loadState();
    loadCreds();
    loadStats();
    log("app.start", { version: app.getVersion(), gameUrl: GAME_URL, maxSlots: MAX_SLOTS, logDir, electron: process.versions.electron });

    ipcMain.handle("nc:state", () => snapshot());
    ipcMain.handle("nc:slot/open", (_e, n) => { if (validSlot(n)) createSlot(n, { focus: true }); return snapshot(); });
    ipcMain.handle("nc:slot/focus", (_e, n) => { if (validSlot(n)) focusSlot(n); return snapshot(); });
    ipcMain.handle("nc:slot/park", (_e, n, on) => { if (validSlot(n)) parkSlot(n, !!on); return snapshot(); });
    ipcMain.handle("nc:slot/reload", (_e, n) => { if (validSlot(n)) reloadSlot(n); return snapshot(); });
    ipcMain.handle("nc:slot/close", (_e, n) => { if (validSlot(n)) closeSlot(n); return snapshot(); });
    ipcMain.handle("nc:slot/mobile", async (_e, n, on) => {
      let ok = false;
      if (validSlot(n)) ok = await setMobile(n, !!on);
      return { ok, state: snapshot() };
    });
    ipcMain.handle("nc:slot/psave", async (_e, n, on) => {
      let ok = false;
      if (validSlot(n)) {
        const r = await setPowerSave(n, !!on);
        ok = !!(r && r.ok);
        if (ok) await refreshStatus(n); // the black screen is the game's; read it back
      }
      return { ok, state: snapshot() };
    });
    ipcMain.handle("nc:slot/sleep", (_e, n) => { if (validSlot(n)) sleepSlot(n); return snapshot(); });
    ipcMain.handle("nc:slot/wake", (_e, n) => { if (validSlot(n)) wakeSlot(n); return snapshot(); });
    ipcMain.handle("nc:slot/gfx", async (_e, n, mode) => {
      let ok = false;
      if (validSlot(n)) {
        ok = await setGfx(n, String(mode || ""));
        if (ok) await refreshStatus(n);
      }
      return { ok, state: snapshot() };
    });
    ipcMain.handle("nc:slot/logout", async (_e, n) => {
      let ok = false;
      if (validSlot(n)) { const r = await logoutSlot(n); ok = !!(r && r.ok); }
      return { ok, state: snapshot() };
    });
    ipcMain.handle("nc:slot/autologin", async (_e, n) => (validSlot(n) ? await autoLogin(n) : { ok: false, why: "slot", state: snapshot() }));
    ipcMain.handle("nc:slot/autoset", async (_e, n) => {
      let ok = false;
      if (validSlot(n)) ok = await openAutoSet(n);
      return { ok, state: snapshot() };
    });
    ipcMain.handle("nc:slot/auto", async (_e, n, on) => {
      let ok = false;
      if (validSlot(n)) {
        ok = await setAuto(n, !!on);
        if (ok) await refreshStatus(n); // NC.Auto.on is the truth, not the click
      }
      return { ok, state: snapshot() };
    });
    ipcMain.handle("nc:slot/safety", (_e, n, on) => {
      if (validSlot(n)) setSafety(n, !!on);
      return { ok: validSlot(n), state: snapshot() };
    });
    ipcMain.handle("nc:slot/defend", (_e, n, on) => {
      if (validSlot(n)) setDefend(n, !!on);
      return { ok: validSlot(n), state: snapshot() };
    });
    ipcMain.handle("nc:slot/autocfg", async (_e, n, cfg) => {
      let ok = false;
      if (validSlot(n) && cfg && typeof cfg === "object") {
        ok = await setAutoCfg(n, cfg);
        if (ok) await refreshStatus(n); // the card and the safe-support read-back need the real values
      }
      return { ok, state: snapshot() };
    });
    ipcMain.handle("nc:slot/sellcfg", async (_e, n, p) => {
      let ok = false;
      if (validSlot(n) && p && typeof p === "object") ok = await setSellCfg(n, p);
      return { ok, state: snapshot() };
    });
    ipcMain.handle("nc:slot/trim", async (_e, n) => {
      let ok = false;
      if (validSlot(n)) ok = await trimSlot(n);
      return { ok, state: snapshot() };
    });
    ipcMain.handle("nc:creds/get", (_e, n) => {
      if (!validSlot(n)) return { user: "", pass: "" };
      const c = credsCache[n];
      if (!c) return { user: "", pass: "" };
      let pass = "";
      try { if (c.pass) pass = safeStorage.decryptString(Buffer.from(c.pass, "base64")); } catch { pass = ""; }
      return { user: c.user || "", pass: pass };
    });
    ipcMain.handle("nc:creds/set", (_e, n, user, pass) => {
      if (!validSlot(n)) return { ok: false };
      let enc = "";
      if (pass) {
        try {
          if (!safeStorage.isEncryptionAvailable()) return { ok: false, why: "no-dpapi" };
          enc = safeStorage.encryptString(String(pass)).toString("base64");
        } catch { return { ok: false, why: "encrypt" }; }
      }
      credsCache[n] = { user: String(user || "").slice(0, 160), pass: enc, at: Date.now() };
      saveCreds();
      log("creds.saved", { slot: n, hasPass: !!enc });
      broadcast();
      return { ok: true, state: snapshot() };
    });
    ipcMain.handle("nc:creds/clear", (_e, n) => {
      if (!validSlot(n)) return { ok: false };
      delete credsCache[n];
      saveCreds();
      log("creds.clear", { slot: n });
      broadcast();
      return { ok: true, state: snapshot() };
    });
    ipcMain.handle("nc:stats", (_e, key, days) => statsSeries(String(key || ""), days));
    ipcMain.handle("nc:stats/hourly", (_e, key, hours) => statsHourly(String(key || ""), hours));
    ipcMain.handle("nc:stats/csv", (_e, key, days) => statsCsv(String(key || ""), days));
    ipcMain.handle("nc:stats/list", () => Object.keys(stats).map((k) => ({
      key: k,
      name: (stats[k] && stats[k].name) || "",
      account: (stats[k] && stats[k].account) || "",
      days: Object.keys((stats[k] && stats[k].days) || {}).length
    })));
    ipcMain.handle("nc:logs", () => { try { fs.mkdirSync(logDir, { recursive: true }); } catch { /* ignore */ } shell.openPath(logDir); return true; });
    ipcMain.handle("nc:logging", (_e, on) => { setLogging(!!on); return snapshot(); });
    ipcMain.handle("nc:notify", (_e, on) => {
      state.notify = !!on;
      saveState();
      log("notify.set", { on: state.notify });
      broadcast();
      return snapshot();
    });
    ipcMain.handle("nc:quit", () => { quitting = true; app.quit(); return true; });

    createManager();

    // v0.7.3: the app starts with the manager only; no game screen opens by itself.
    // The cards show "ปิดอยู่" and the owner opens them (or กด เปิดทั้งหมด) when ready.

    pollTimer = setInterval(() => { for (const s of slots.values()) probeSlot(s); }, POLL_MS);

    if (process.env.NC_SMOKE) {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      require("./dev-smoke")({ slots, setMobile, parkSlot, sleepSlot, wakeSlot, log, wait })
        .catch((e) => logErr("smoke.failed", { error: String(e && e.message) }));
    }
  });

  app.on("window-all-closed", () => { /* the manager owns the app; its close quits */ });
  app.on("before-quit", () => {
    quitting = true;
    if (quitLogged) return;
    quitLogged = true;
    clearInterval(pollTimer);
    pollTimer = null;
    for (let n = 1; n <= MAX_SLOTS; n++) slotState(n).open = !!(slots.get(n) && slots.get(n).win && !slots.get(n).win.isDestroyed());
    flushState();
    flushStats();
    log("app.quit", {});
  });
}

function validSlot(n) {
  return Number.isInteger(n) && n >= 1 && n <= MAX_SLOTS;
}
