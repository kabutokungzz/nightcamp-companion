"use strict";

// Every channel the manager preload can call. The handlers only validate the slot and
// delegate; the work lives in windows/auto/autologin/probe.
const fs = require("node:fs");
const { ipcMain, app, shell, safeStorage } = require("./electron");
const { logDir } = require("./env");
const store = require("./store");
const { validSlot, state, saveState, creds } = store;
const { log } = require("./log");
const statsApi = require("./stats");
const { snapshot, broadcast } = require("./snapshot");
const {
  createSlot, focusSlot, parkSlot, reloadSlot, closeSlot, sleepSlot, wakeSlot,
  setMobile, setPowerSave, setGfx, logoutSlot, openAutoSet, trimSlot,
} = require("./windows");
const { setAuto, setSafety, setDefend, setAutoCfg, setSellCfg, spotAction, setScreenAwake, lifeAction } = require("./auto");
const { autoLogin } = require("./autologin");
const { refreshStatus } = require("./probe");

function setLogging(on) {
  const next = !!on;
  if (!next && state.logging) log("log.off", {});
  state.logging = next;
  saveState();
  if (next) log("log.on", {});
  broadcast();
}

function registerIpc() {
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
  ipcMain.handle("nc:slot/spot", async (_e, n, action) => {
    let ok = false;
    if (validSlot(n)) ok = await spotAction(n, String(action || ""));
    if (ok) await refreshStatus(n);
    return { ok, state: snapshot() };
  });
  ipcMain.handle("nc:slot/screen-awake", async (_e, n, on) => {
    let ok = false;
    if (validSlot(n)) {
      ok = await setScreenAwake(n, !!on);
      if (ok) await refreshStatus(n);
    }
    return { ok, state: snapshot() };
  });
  ipcMain.handle("nc:slot/life", async (_e, n, action) => {
    let ok = false;
    if (validSlot(n)) ok = await lifeAction(n, String(action || ""));
    if (ok) await refreshStatus(n);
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
    const c = creds[n];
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
    creds[n] = { user: String(user || "").slice(0, 160), pass: enc, at: Date.now() };
    store.saveCreds();
    log("creds.saved", { slot: n, hasPass: !!enc });
    broadcast();
    return { ok: true, state: snapshot() };
  });
  ipcMain.handle("nc:creds/clear", (_e, n) => {
    if (!validSlot(n)) return { ok: false };
    delete creds[n];
    store.saveCreds();
    log("creds.clear", { slot: n });
    broadcast();
    return { ok: true, state: snapshot() };
  });
  ipcMain.handle("nc:stats", (_e, key, days) => statsApi.statsSeries(String(key || ""), days));
  ipcMain.handle("nc:stats/hourly", (_e, key, hours) => statsApi.statsHourly(String(key || ""), hours));
  ipcMain.handle("nc:stats/csv", (_e, key, days) => statsApi.statsCsv(String(key || ""), days));
  ipcMain.handle("nc:stats/list", () => Object.keys(statsApi.stats).map((k) => ({
    key: k,
    name: (statsApi.stats[k] && statsApi.stats[k].name) || "",
    account: (statsApi.stats[k] && statsApi.stats[k].account) || "",
    days: Object.keys((statsApi.stats[k] && statsApi.stats[k].days) || {}).length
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
  ipcMain.handle("nc:quit", () => { store.quitting = true; app.quit(); return true; });
}

module.exports = { registerIpc, setLogging };
