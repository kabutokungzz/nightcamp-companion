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
//  - every action and every state change goes to companion-<day>.log + .jsonl

const { app, BrowserWindow, ipcMain, Menu, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs");

const GAME_URL = (process.env.NC_GAME_URL || "https://play.nightcamp.app/").trim();
const GAME_ORIGIN = new URL(GAME_URL).origin;
const MAX_SLOTS = 2; // the game's own cap is 2 windows per machine, so the app is built for the same two
const POLL_MS = 2000;
const PROBE_TIMEOUT_MS = 4000;

let managerWin = null;
let quitting = false;
let saveTimer = null;
let pollTimer = null;

const slots = new Map(); // n -> slot
const state = { slots: {}, manager: null };

// ---------------------------------------------------------------- paths / log

app.setName("Night Camp Monitor");
// the owner's browser is Thai; the game follows the browser's language
if (!process.env.NC_LANG) app.commandLine.appendSwitch("lang", "th-TH");
const userData = app.getPath("userData");
const logDir = path.join(userData, "logs");
const sleepDir = path.join(userData, "sleep");
const stateFile = path.join(userData, "state.json");
try { fs.mkdirSync(sleepDir, { recursive: true }); } catch { /* ignore */ }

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
    }
  } catch { /* first run */ }
  // a machine that already had this app keeps logging; a fresh install (another person's PC) starts quiet
  if (typeof state.logging !== "boolean") state.logging = had;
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
  if (out.online && !out.lobby && !out.login && !out.intro && p && NC.HudView && typeof NC.HudView.hero === "function") {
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
        const S = NC.Auto && NC.Auto.set && NC.Auto.set.sell;
        const A = NC.Auto && NC.Auto.set;
        if (S) {
          let party = [];
          try {
            const pn = NC.PartyNet;
            if (pn && pn.others) {
              const lead = pn.roster && pn.roster() ? pn.roster().lead : null;
              for (const k of pn.others()) party.push({ key: String(k), name: (pn.nameOf ? pn.nameOf(k) : String(k)) || String(k), leader: lead === k });
            }
          } catch (e) { /* no party */ }
          autoSet = {
            on: !!S.on, fix: !!S.fix, fixAt: Math.round((S.fixAt || 0) * 100), buy: !!S.buy, red: S.red | 0, blue: S.blue | 0, atCamp: !!S.atCamp,
            mode: A.mode === "support" ? "support" : "farm", supFight: !!A.supFight, supLock: A.supLock || "",
            supportJob: !!(NC.isSupportJob && NC.isSupportJob(p.job)), party: party,
            sell: {
              on: !!S.on, at: S.at, atCamp: !!S.atCamp, fix: !!S.fix, fixAt: S.fixAt, keepLuck: !!S.keepLuck,
              matAuto: !!S.matAuto, matPrice: S.matPrice | 0, buy: !!S.buy, red: S.red | 0, blue: S.blue | 0,
              redSize: S.redSize || "auto", blueSize: S.blueSize || "auto", gearBy: S.gearBy || {}
            },
            rules: (function () {
              const R = NC.AutoPremium && NC.AutoPremium.RULES;
              if (!R) return null;
              return {
                sellAt: { min: R.sellAt.min, max: R.sellAt.max, step: R.sellAt.step },
                fixAt: R.fixAt, potSize: R.potSize, potMax: R.potMax, potStepN: R.potStepN, priceSteps: R.priceSteps,
                groups: (R.groups || []).map(function (g) { return [g[0], g[1]]; }), sellGear: R.sellGear
              };
            })()
          };
        }
      } catch (e) { /* the hero still shows */ }
      out.hero = {
        name: h.name, job: h.job, lv: h.lv, jobLv: h.jobLv,
        hp: h.hp, maxHp: h.maxHp, sp: h.sp, maxSp: h.maxSp,
        hpPct: Math.round(h.hpPct * 10) / 10, spPct: Math.round(h.spPct * 10) / 10,
        xpPct: Math.round(h.xpPct * 10) / 10, xpText: h.xpText,
        jxpText: h.jxpText, coins: h.coins,
        auto: !!(NC.Auto && NC.Auto.on),
        dead: !!(p.dead > 0),
        sit: !!p.sit,
        ch: (NC.Online && NC.Online.channelId) || "",
        rtt: (NC.Online && NC.Online.rtt != null) ? Math.round(NC.Online.rtt) : null,
        pots: { red: p.potions | 0, blue: p.spPotions | 0 },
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
      kind: "game", account: r.account, hero: r.hero, map: r.map || "",
      net: r.net, online: r.online, badge: r.badge, badgeBad: r.badgeBad, href: r.href,
      mobileOn: r.mobileOn, psave: r.psave, gfx: r.gfx,
    };
  }
  if (r.login) return { kind: "login", account: r.account, href: r.href };
  if (r.lobby) return { kind: "lobby", account: r.account, href: r.href };
  if (r.intro) return { kind: "intro", account: r.account, href: r.href };
  if (r.inHud && r.online) return { kind: "game", account: r.account, href: r.href, net: r.net, online: r.online, badge: r.badge, badgeBad: r.badgeBad, mobileOn: r.mobileOn, psave: r.psave, gfx: r.gfx };
  return { kind: "loading", account: r.account, href: r.href };
}

async function probeSlot(s) {
  const win = s.win;
  if (!win || win.isDestroyed()) return;
  const wc = win.webContents;
  if (wc.isLoading()) {
    if (s.status.kind !== "loading") setStatus(s, { kind: "loading" });
    return;
  }
  try {
    const r = await Promise.race([
      wc.executeJavaScript(PROBE_JS, false),
      new Promise((_, reject) => setTimeout(() => reject(new Error("probe timeout")), PROBE_TIMEOUT_MS)),
    ]);
    setStatus(s, deriveStatus(r));
    maybeSafety(s);
  } catch {
    if (s.status.kind !== "loading") setStatus(s, { kind: "loading" });
    // navigation in flight or a busy page: the next tick reads it again
  }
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
  // event lines worth analysing later: deaths, AUTO, maps, low HP, worn gear, empty bottles
  try {
    const ph = prev.hero, nh = next.hero;
    if (ph && nh && next.kind === "game") {
      const who = { slot: s.n, hero: nh.name, lv: nh.lv };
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
  if (changed) {
    if (next.kind === "game" && next.hero) {
      log("slot.status", { slot: s.n, kind: next.kind, account: next.account, hero: next.hero.name, lv: next.hero.lv, map: next.map, online: next.online, psave: !!next.psave, gfx: next.gfx || "", auto: next.hero.autoSet || null });
    } else if (next.kind === "error") {
      logErr("slot.status", { slot: s.n, kind: next.kind, error: next.error });
    } else {
      log("slot.status", { slot: s.n, kind: next.kind, account: next.account, online: next.online });
    }
    broadcast();
  } else {
    // value-only updates (HP/SP/EXP) reach the manager without a log line
    broadcastLight();
  }
}

// ---------------------------------------------------------------- windows

function allowNavigation(url) {
  try {
    const u = new URL(url);
    return u.origin === GAME_ORIGIN || /(^|\.)nightcamp\.app$/.test(u.hostname);
  } catch { return false; }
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
  const args = [`--nc-slot=${n}`, `--nc-mobile=${mobile ? 1 : 0}`];
  if (restore && fs.existsSync(snap)) args.push(`--nc-restore=${snap}`);
  const win = new BrowserWindow({
    width, height,
    x: Number.isFinite(st.x) ? st.x : undefined,
    y: Number.isFinite(st.y) ? st.y : undefined,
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
    log("slot.ready", { slot: n, mobile, bounds: win.getBounds() });
    broadcast();
  });
  win.on("show", () => { if (s.parked) { s.parked = false; broadcast(); } });
  win.on("hide", () => { /* parked */ });
  win.on("move", () => { const b = win.getBounds(); st.x = b.x; st.y = b.y; st.w = b.width; st.h = b.height; saveState(); });
  win.on("resize", () => { const b = win.getBounds(); st.w = b.width; st.h = b.height; saveState(); });
  win.on("unresponsive", () => { logErr("slot.unresponsive", { slot: n }); s.status = { kind: "error", error: "unresponsive" }; broadcast(); });
  win.on("render-process-gone", (_e, d) => { logErr("slot.renderer.gone", { slot: n, reason: d && d.reason }); s.status = { kind: "error", error: (d && d.reason) || "crashed" }; broadcast(); });
  win.webContents.on("did-fail-load", (_e, code, desc, url, main) => {
    if (main && code !== -3) logErr("slot.load.failed", { slot: n, code, desc: String(desc || "").slice(0, 120), url: String(url || "").slice(0, 200) });
  });
  win.webContents.on("did-finish-load", () => log("slot.loaded", { slot: n, url: String(win.webContents.getURL()).slice(0, 200) }));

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
    const b = win.getBounds(); st.x = b.x; st.y = b.y; st.w = b.width; st.h = b.height;
    if (!quitting) st.open = false;
    saveState();
    log("slot.window.close", { slot: n, quitting });
  });
  win.on("closed", () => {
    slots.delete(n);
    if (!quitting) broadcast();
  });

  log("slot.open", { slot: n, mobile, url: GAME_URL, bounds: win.getBounds() });
  win.loadURL(GAME_URL).catch((e) => {
    if (e && e.code !== "ERR_ABORTED") logErr("slot.load.error", { slot: n, error: String(e && e.message) });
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
  s.win.webContents.reload();
  broadcast();
}

function closeSlot(n) {
  const st = slotState(n);
  const s = slots.get(n);
  if (s && s.win && !s.win.isDestroyed()) { s.win.close(); return; }
  if (st.asleep) { st.asleep = false; st.open = false; saveState(); log("slot.forget", { slot: n }); broadcast(); }
}

// "หลับ": keep the page's tab storage on disk, then throw the whole renderer away.
// The character leaves the world (AUTO stops); waking loads the game again with the
// same account from the partition, so no password is typed.
function sleepSlot(n) {
  const s = slots.get(n);
  const st = slotState(n);
  if (!s || !s.win || s.win.isDestroyed()) return;
  (async () => {
    try {
      const data = await s.win.webContents.executeJavaScript(SNAP_JS, false);
      fs.writeFileSync(path.join(sleepDir, `slot${n}.json`), JSON.stringify({ at: Date.now(), ls: data.ls || {}, ss: data.ss || {} }));
      log("slot.sleep.snapshot", { slot: n, ls: Object.keys((data && data.ls) || {}).length, ss: Object.keys((data && data.ss) || {}).length });
    } catch (e) {
      warn("slot.sleep.snapshot.failed", { slot: n, error: String(e && e.message) });
    }
    st.asleep = true;
    st.open = false;
    saveState();
    log("slot.sleep", { slot: n });
    try { s.win.destroy(); } catch (e) { warn("slot.sleep.destroy.failed", { slot: n, error: String(e && e.message) }); }
    broadcast();
  })();
}

function wakeSlot(n) {
  const st = slotState(n);
  st.asleep = false;
  saveState();
  log("slot.wake.sleep", { slot: n });
  createSlot(n, { focus: true, restore: true });
  broadcast();
}

async function setMobile(n, on) {
  const st = slotState(n);
  st.mobile = !!on;
  saveState();
  log("slot.mobile", { slot: n, on: !!on });
  const s = slots.get(n);
  if (s && s.win && !s.win.isDestroyed()) {
    try {
      // the game's own switch (js/mobile.js NC.Mobile.set): live, no reload; it also keeps nightcamp.touch.v1
      const live = await s.win.webContents.executeJavaScript(
        `(() => {
          const M = window.NC && NC.Mobile;
          if (M && M.set) { M.set(${on ? '"on"' : '"off"'}); return !!M.on; }
          try { localStorage.setItem("nightcamp.touch.v1", ${on ? '"on"' : '"off"'}); } catch (e) {}
          return null;
        })()`, false);
      log("slot.mobile.live", { slot: n, on: !!on, result: live });
    } catch (e) { warn("slot.mobile.write.failed", { slot: n, error: String(e && e.message) }); }
    s.mobile = !!on;
  }
  broadcast();
}

// the game's own "พักจอ" (js/powersave.js NC.PowerSave): a black screen, drawing stops,
// keeprun still steps the world and AUTO, the server never hears of it. Mobile HUD only.
async function setPowerSave(n, on) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return { ok: false, why: "closed" };
  try {
    const r = await s.win.webContents.executeJavaScript(
      `(() => {
        const P = window.NC && NC.PowerSave;
        if (!P) return "unsupported";
        if (${on ? "true" : "false"}) return P.enter();
        return P.exit();
      })()`, true);
    log("slot.psave", { slot: n, on: !!on, result: r });
    broadcast();
    return { ok: !!r, result: r };
  } catch (e) {
    warn("slot.psave.failed", { slot: n, error: String(e && e.message) });
    return { ok: false, why: String(e && e.message) };
  }
}

// the game's own quality preset (ESC > ตั้งค่า > คุณภาพภาพ): auto / high / mid / low
async function setGfx(n, mode) {
  const modes = ["auto", "high", "mid", "low"];
  if (!modes.includes(mode)) return;
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return;
  try {
    const r = await s.win.webContents.executeJavaScript(
      `(() => {
        const G = window.NC && NC.Gfx;
        if (!G || !G.set) return "unsupported";
        G.set("mode", ${JSON.stringify(mode)});
        return (G.S && G.S.mode) || "ok";
      })()`, true);
    log("slot.gfx", { slot: n, mode, result: r });
  } catch (e) { warn("slot.gfx.failed", { slot: n, error: String(e && e.message) }); }
  broadcast();
}

// "ลืมบัญชี": the game's own sign-out (online/conn.js O.logout) — the saved way in
// is dropped and the sign-in form comes back, ready for another account.
async function logoutSlot(n) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return { ok: false };
  try {
    const r = await s.win.webContents.executeJavaScript(
      `(async () => {
        const O = window.NC && NC.Online;
        if (!O || !O.logout) return "unsupported";
        try { await O.logout(); return "ok"; } catch (e) { return "fail: " + (e && e.message); }
      })()`, true);
    log("slot.logout", { slot: n, result: r });
    broadcast();
    return { ok: r === "ok", result: r };
  } catch (e) {
    warn("slot.logout.failed", { slot: n, error: String(e && e.message) });
    return { ok: false, why: String(e && e.message) };
  }
}

// "ตั้งค่า AUTO": opens the game's own AUTO settings window (repair at the blacksmith,
// selling round, potion refill) so every option is the game's, not a copy of it.
async function openAutoSet(n) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return;
  focusSlot(n);
  try {
    const r = await s.win.webContents.executeJavaScript(
      `(() => {
        const A = window.NC && NC.Auto;
        const g = window.NC && NC.game;
        if (!A || !A.openSet || !g) return "unsupported";
        A.openSet(g);
        return "ok";
      })()`, true);
    log("slot.autoset.open", { slot: n, result: r });
  } catch (e) { warn("slot.autoset.failed", { slot: n, error: String(e && e.message) }); }
  broadcast();
}

// ---- the AUTO switch and the emergency drink (the support mode's own potion step
// only runs while the friend stands still; on a follow/warp walk it never drinks) ----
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
  if (!s || !s.win || s.win.isDestroyed()) return;
  try {
    const r = await s.win.webContents.executeJavaScript(
      `(() => {
        const A = window.NC && NC.Auto, g = window.NC && NC.game;
        if (!A || !g || typeof A.toggle !== "function") return "unsupported";
        if (!!A.on === ${on ? "true" : "false"}) return "already";
        A.toggle(g);
        return !!A.on;
      })()`, true);
    log("slot.auto", { slot: n, on: !!on, result: r });
  } catch (e) { warn("slot.auto.failed", { slot: n, error: String(e && e.message) }); }
  broadcast();
}

function setSafety(n, on) {  const st = slotState(n);
  st.safety = !!on;
  saveState();
  log("slot.safety", { slot: n, on: !!on });
  broadcast();
}

// AUTO's mode (farm / support / support+fight) and who the support follows
async function setAutoCfg(n, cfg) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return;
  const bits = [];
  if (cfg.mode === "support" || cfg.mode === "farm") bits.push(`S.mode = ${JSON.stringify(cfg.mode)};`);
  if (typeof cfg.supFight === "boolean") bits.push(`S.supFight = ${cfg.supFight ? "true" : "false"};`);
  if (typeof cfg.supLock === "string") bits.push(`S.supLock = ${JSON.stringify(cfg.supLock.slice(0, 80))};`);
  if (!bits.length) return;
  try {
    const r = await s.win.webContents.executeJavaScript(
      `(() => {
        const A = window.NC && NC.Auto, S = A && A.set;
        if (!S) return "unsupported";
        ${bits.join("\n        ")}
        if (A.saveSet) A.saveSet();
        return { mode: S.mode, supFight: !!S.supFight, supLock: S.supLock || "" };
      })()`, true);
    log("slot.autocfg", { slot: n, cfg: cfg, result: r });
  } catch (e) { warn("slot.autocfg.failed", { slot: n, error: String(e && e.message) }); }
  broadcast();
}

function maybeSafety(s) {
  const st = slotState(s.n);
  if (!st.safety) return;
  const h = s.status && s.status.hero;
  if (!h || s.status.kind !== "game" || h.dead || h.sit) return;
  const now = Date.now();
  if (now - (s.lastDrink || 0) < 2600) return;
  const red = (h.bottles && h.bottles[0] && h.bottles[0].count) | 0;
  const blue = (h.bottles && h.bottles[1] && h.bottles[1].count) | 0;
  let color = "";
  if (h.hpPct <= 40 && red > 0) color = "red";
  else if (h.spPct <= 20 && blue > 0) color = "blue";
  if (!color) return;
  s.lastDrink = now;
  s.win.webContents.executeJavaScript(
    `(() => {
      const NC = window.NC;
      if (!NC || !NC.drinkPotion) return false;
      return !!NC.drinkPotion(NC.game, NC.game.player, ${JSON.stringify(color)});
    })()`, true)
    .then((ok) => { if (ok) log("slot.safety.drink", { slot: s.n, color: color, hp: h.hpPct, sp: h.spPct }); })
    .catch(() => { /* the next probe tries again */ });
}

// the AUTO sell round's settings (weight line, repair, potion refill, what gear may go)
const GEAR_GROUPS = ["weapon", "hat", "top", "pants", "cape", "shield", "acc", "glasses"];
const GEAR_VALUES = ["", "common", "rare", "epic"];
async function setSellCfg(n, p) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed() || !p || typeof p !== "object") return;
  const patch = {};
  if (typeof p.on === "boolean") patch.on = p.on;
  if (Number.isFinite(p.at)) patch.at = Math.max(40, Math.min(90, Math.round(p.at / 5) * 5)) / 100;
  if (typeof p.atCamp === "boolean") patch.atCamp = p.atCamp;
  if (typeof p.fix === "boolean") patch.fix = p.fix;
  if (Number.isFinite(p.fixAt) && [10, 20, 30, 50].includes(Math.round(p.fixAt))) patch.fixAt = Math.round(p.fixAt) / 100;
  if (typeof p.keepLuck === "boolean") patch.keepLuck = p.keepLuck;
  if (typeof p.matAuto === "boolean") patch.matAuto = p.matAuto;
  if ([0, 5, 10, 20, 50, 100, 200, 500, 1000].includes(p.matPrice)) patch.matPrice = p.matPrice;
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
    const r = await s.win.webContents.executeJavaScript(
      `(() => {
        const A = window.NC && NC.Auto, S = A && A.set, sell = S && S.sell;
        if (!sell) return "unsupported";
        const P = ${JSON.stringify(patch)};
        for (const k in P) if (k !== "gearBy") sell[k] = P[k];
        if (P.gearBy) sell.gearBy = Object.assign({}, sell.gearBy, P.gearBy);
        if (A.saveSet) A.saveSet();
        return { on: !!sell.on, at: sell.at, fix: !!sell.fix, fixAt: sell.fixAt, red: sell.red | 0, blue: sell.blue | 0 };
      })()`, true);
    log("slot.sellcfg", { slot: n, patch: patch, result: r });
  } catch (e) { warn("slot.sellcfg.failed", { slot: n, error: String(e && e.message) }); }
  broadcast();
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
      memMB: (pid && mem.get(pid)) || 0,
      status: (s && s.status) || { kind: st.asleep ? "asleep" : "closed" },
    });
  }
  if (process.env.NC_FIXTURE === "1") fixture(list);
  return { app: { version: app.getVersion(), maxSlots: MAX_SLOTS, gameUrl: GAME_URL, logDir, memMB: totalMem, logging: !!state.logging }, slots: list };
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
function broadcastLight() {
  if (managerWin && !managerWin.isDestroyed()) managerWin.webContents.send("nc:update", snapshot());
}

// ---------------------------------------------------------------- manager window

function createManager() {
  const b = state.manager || {};
  managerWin = new BrowserWindow({
    width: Number(b.w) || 1020,
    height: Number(b.h) || 720,
    x: Number.isFinite(b.x) ? b.x : undefined,
    y: Number.isFinite(b.y) ? b.y : undefined,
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
  managerWin.loadFile(path.join(__dirname, "manager", "index.html"));
  managerWin.once("ready-to-show", () => {
    managerWin.show();
    log("manager.ready", { shot: !!process.env.NC_SHOT });
    if (process.env.NC_SHOT) {
      setTimeout(async () => {
        try {
          if (process.env.NC_SHOT_MODAL) {
            await managerWin.webContents.executeJavaScript(
              `(() => { const b = document.querySelector('[data-act="sell"]'); if (b) b.click(); })()`, true);
            await new Promise((r) => setTimeout(r, 400));
          }
          const img = await managerWin.webContents.capturePage();
          fs.writeFileSync(process.env.NC_SHOT, img.toPNG());
          log("dev.shot", { file: process.env.NC_SHOT });
        } catch (e) { logErr("dev.shot.failed", { error: String(e && e.message) }); }
      }, Number(process.env.NC_SHOT_DELAY) || 1800);
    }
  });
  const saveBounds = () => { const r = managerWin.getBounds(); state.manager = { x: r.x, y: r.y, w: r.width, h: r.height }; saveState(); };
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
    log("app.start", { version: app.getVersion(), gameUrl: GAME_URL, maxSlots: MAX_SLOTS, logDir, electron: process.versions.electron });

    ipcMain.handle("nc:state", () => snapshot());
    ipcMain.handle("nc:slot/open", (_e, n) => { if (validSlot(n)) createSlot(n, { focus: true }); return snapshot(); });
    ipcMain.handle("nc:slot/focus", (_e, n) => { if (validSlot(n)) focusSlot(n); return snapshot(); });
    ipcMain.handle("nc:slot/park", (_e, n, on) => { if (validSlot(n)) parkSlot(n, !!on); return snapshot(); });
    ipcMain.handle("nc:slot/reload", (_e, n) => { if (validSlot(n)) reloadSlot(n); return snapshot(); });
    ipcMain.handle("nc:slot/close", (_e, n) => { if (validSlot(n)) closeSlot(n); return snapshot(); });
    ipcMain.handle("nc:slot/mobile", async (_e, n, on) => { if (validSlot(n)) await setMobile(n, !!on); return snapshot(); });
    ipcMain.handle("nc:slot/psave", async (_e, n, on) => { if (validSlot(n)) await setPowerSave(n, !!on); return snapshot(); });
    ipcMain.handle("nc:slot/sleep", (_e, n) => { if (validSlot(n)) sleepSlot(n); return snapshot(); });
    ipcMain.handle("nc:slot/wake", (_e, n) => { if (validSlot(n)) wakeSlot(n); return snapshot(); });
    ipcMain.handle("nc:slot/gfx", async (_e, n, mode) => { if (validSlot(n)) await setGfx(n, String(mode || "")); return snapshot(); });
    ipcMain.handle("nc:slot/logout", async (_e, n) => { if (validSlot(n)) await logoutSlot(n); return snapshot(); });
    ipcMain.handle("nc:slot/autoset", async (_e, n) => { if (validSlot(n)) await openAutoSet(n); return snapshot(); });
    ipcMain.handle("nc:slot/auto", async (_e, n, on) => { if (validSlot(n)) await setAuto(n, !!on); return snapshot(); });
    ipcMain.handle("nc:slot/safety", (_e, n, on) => { if (validSlot(n)) setSafety(n, !!on); return snapshot(); });
    ipcMain.handle("nc:slot/autocfg", async (_e, n, cfg) => {
      if (validSlot(n) && cfg && typeof cfg === "object") await setAutoCfg(n, cfg);
      return snapshot();
    });
    ipcMain.handle("nc:slot/sellcfg", async (_e, n, p) => {
      if (validSlot(n) && p && typeof p === "object") await setSellCfg(n, p);
      return snapshot();
    });
    ipcMain.handle("nc:logs", () => { shell.openPath(logDir); return true; });
    ipcMain.handle("nc:logging", (_e, on) => { setLogging(!!on); return snapshot(); });
    ipcMain.handle("nc:quit", () => { quitting = true; app.quit(); return true; });

    createManager();

    const wantOpen = [];
    for (let n = 1; n <= MAX_SLOTS; n++) if (slotState(n).open && !slotState(n).asleep) wantOpen.push(n);
    if (process.env.NC_FIXTURE !== "1") for (const n of wantOpen) createSlot(n);

    pollTimer = setInterval(() => { for (const s of slots.values()) probeSlot(s); }, POLL_MS);

    if (process.env.NC_SMOKE) {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      require("./dev-smoke")({ slots, setMobile, parkSlot, sleepSlot, wakeSlot, log, wait })
        .catch((e) => logErr("smoke.failed", { error: String(e && e.message) }));
    }
  });

  app.on("window-all-closed", () => { /* the manager owns the app; its close quits */ });
  app.on("before-quit", () => {
    if (quitting && !pollTimer) return;
    quitting = true;
    clearInterval(pollTimer);
    pollTimer = null;
    for (let n = 1; n <= MAX_SLOTS; n++) slotState(n).open = !!(slots.get(n) && slots.get(n).win && !slots.get(n).win.isDestroyed());
    flushState();
    log("app.quit", {});
  });
}

function validSlot(n) {
  return Number.isInteger(n) && n >= 1 && n <= MAX_SLOTS;
}
