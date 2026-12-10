"use strict";

// Night Camp Monitor — composition root only: load the saved state, register the IPC,
// open the manager and start the 2 s poll. The work lives in src/main/*.
//
//  - one window per account, each with its own persistent session partition
//  - the manager window reads the status the player can already see on screen
//    (the game's own HUD/values, never a packet or a hidden channel)
//  - "park" hides a screen: the game stops drawing but keeps its timers, so the
//    hero stays online (the game's keeprun.js already knows an Electron window)
//  - "mobile" turns on the game's own mobile HUD (nightcamp.touch.v1), the same
//    switch as ESC > ตั้งค่า > ปุ่มแบบมือถือ
//  - Windows toasts on its own transitions, per day and per hour stats with a CSV
//    export, and a sign-in that fills the game's own form from the saved password
//    (DPAPI) — never a hidden channel, never a bypass
//  - every action and every state change goes to companion-<day>.log + .jsonl

const { app, Menu, powerMonitor } = require("./main/electron");
const { GAME_URL, MAX_SLOTS, POLL_MS, logDir } = require("./main/env");
const store = require("./main/store");
const { state, slots, validSlot, loadState, flushState, loadCreds } = store;
const { log, logErr } = require("./main/log");
const statsApi = require("./main/stats");
const { stats, loadStats, flushStats, trackStats, localDay, statsDay, statsSeries, statsHourly, statsCsv } = statsApi;
const snapshotApi = require("./main/snapshot");
const { snapshot, getManagerWin } = snapshotApi;
const { notifySlot, maybeNotify, setFocusSlot } = require("./main/notify");
const { setStatus, probeSlot } = require("./main/probe");
const { autoLogin, autoLoginScript, AUTOLOGIN_CHECK_JS } = require("./main/autologin");
const windowsApi = require("./main/windows");
const { focusSlot, sleepSlot, wakeSlot, setMobile, parkSlot } = windowsApi;
const { createManager } = require("./main/manager");
const { registerIpc } = require("./main/ipc");
const { releaseAllScreenAwake, restoreAllScreenAwake } = require("./main/auto");

const credsCache = store.creds; // stable object: loadCreds fills it, never replaces it

// the toast's click focuses that slot (injected, so notify.js stays window-free)
setFocusSlot(focusSlot);

let pollTimer = null;
let idleTimer = null;
let idleReleased = false;

// Windows starts its screen-off timer from the last input; the game's wake lock would
// otherwise hold the display on forever. After two idle minutes, release it; when the
// owner comes back, ask for it again (unless the manager is minimised or a screen is parked).
function startIdleWatch() {
  if (idleTimer) return;
  idleTimer = setInterval(() => {
    try {
      const idle = powerMonitor.getSystemIdleTime();
      const win = getManagerWin();
      const hidden = !!(win && !win.isDestroyed() && (win.isMinimized() || !win.isVisible()));
      if (idle >= 120 && !idleReleased) {
        idleReleased = true;
        releaseAllScreenAwake();
        log("screenawake.idle", { idle });
      } else if (idle < 30 && idleReleased) {
        idleReleased = false;
        if (!hidden) restoreAllScreenAwake();
      }
    } catch { /* powerMonitor unavailable: the manual button still works */ }
  }, 15000);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const win = getManagerWin();
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    loadState();
    loadCreds();
    loadStats();
    log("app.start", { version: app.getVersion(), gameUrl: GAME_URL, maxSlots: MAX_SLOTS, logDir, electron: process.versions.electron });

    registerIpc();
    createManager();

    // a locked screen is the owner leaving: release the game's wake lock; on unlock,
    // ask again only where AUTO is still on
    try {
      powerMonitor.on("lock-screen", () => releaseAllScreenAwake());
      powerMonitor.on("unlock-screen", () => restoreAllScreenAwake());
    } catch { /* older Windows: minimising the manager still releases */ }

    // v0.7.3: the app starts with the manager only; no game screen opens by itself.
    // The cards show "ปิดอยู่" and the owner opens them (or กด เปิดทั้งหมด) when ready.
    pollTimer = setInterval(() => { for (const s of slots.values()) probeSlot(s); }, POLL_MS);
    startIdleWatch();

    if (process.env.NC_SMOKE) {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      require("./dev-smoke")({ slots, setMobile, parkSlot, sleepSlot, wakeSlot, log, wait })
        .catch((e) => logErr("smoke.failed", { error: String(e && e.message) }));
    }
  });

  app.on("window-all-closed", () => { /* the manager owns the app; its close quits */ });
  app.on("before-quit", () => {
    store.quitting = true;
    if (store.quitLogged) return;
    store.quitLogged = true;
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
    if (idleTimer) clearInterval(idleTimer);
    idleTimer = null;
    for (let n = 1; n <= MAX_SLOTS; n++) {
      const s = slots.get(n);
      store.slotState(n).open = !!(s && s.win && !s.win.isDestroyed());
    }
    releaseAllScreenAwake();
    flushState();
    flushStats();
    log("app.quit", {});
  });
}

// The QA harness appends a tail that reads these names from this module's scope. Keep the
// bindings above (state, slots, snapshot, setStatus, maybeNotify, notifySlot, trackStats,
// stats*, flushStats, loadState, autoLogin*, focusSlot, validSlot, stats, credsCache).
void [state, snapshot, setStatus, maybeNotify, notifySlot, trackStats, localDay, statsDay,
  statsSeries, statsHourly, statsCsv, flushStats, validSlot, stats, autoLogin,
  autoLoginScript, AUTOLOGIN_CHECK_JS, credsCache];
