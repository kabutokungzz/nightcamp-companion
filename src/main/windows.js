"use strict";

// Slot windows and the game own screen switches: open/focus/park/reload/close, hibernate,
// wake, mobile HUD, power save, graphics, sign out and the RAM trim.
const path = require("node:path");
const fs = require("node:fs");
const { execFile } = require("node:child_process");
const { BrowserWindow, app, session, shell } = require("./electron");
const { GAME_URL, sleepDir } = require("./env");
const store = require("./store");
const { slots, slotState, saveState } = store;
const { log, warn, logErr } = require("./log");
const { broadcast } = require("./snapshot");
const { applyMode, setScreenAwake } = require("./auto");
const { fitBounds, allowNavigation, withTimeout } = require("./util");
const { SNAP_JS } = require("./scripts");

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
      preload: path.join(__dirname, "..", "game-preload.js"),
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
    if (!store.quitting) {
      st.open = false;
      // the owner closed a window a sleep still owned: that sleep did not finish, so the slot
      // must not keep saying "หลับ" with no window behind it
      if (s.sn || s.sleeping) st.asleep = false;
    }
    saveState();
    log("slot.window.close", { slot: n, quitting: store.quitting });
  });
  win.on("closed", () => {
    if (s.sn || s.sleeping) { st.asleep = false; saveState(); } // closed while a sleep was in flight
    slots.delete(n);
    if (!store.quitting) broadcast();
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
    setScreenAwake(n, false); // a hidden screen must not keep the display awake
    log("slot.park", { slot: n });
  } else {
    s.parked = false;
    s.win.show();
    s.win.focus();
    if (s.status && s.status.hero && s.status.hero.auto) setScreenAwake(n, true);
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
      if (entered) setScreenAwake(n, false); // the game's black screen must not hold the display on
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
    if (ok && s.status && s.status.hero && s.status.hero.auto) setScreenAwake(n, true);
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

module.exports = { createSlot, focusSlot, parkSlot, reloadSlot, closeSlot, sleepSlot, wakeSlot, setMobile, setPowerSave, setGfx, logoutSlot, openAutoSet, trimSlot };
