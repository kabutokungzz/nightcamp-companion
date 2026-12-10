"use strict";

// The manager window: one hidden-until-ready BrowserWindow, its bounds saved, and the
// rule that it may never navigate or open a popup (its preload can read the saved password).
const path = require("node:path");
const fs = require("node:fs");
const { BrowserWindow, shell, app } = require("./electron");
const store = require("./store");
const { state, saveState } = store;
const { log, logErr } = require("./log");
const { snapshot, setManagerWin } = require("./snapshot");
const { fitBounds } = require("./util");
const { releaseAllScreenAwake, restoreAllScreenAwake } = require("./auto");

let managerWin = null;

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
      preload: path.join(__dirname, "..", "manager-preload.js"),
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
  managerWin.loadFile(path.join(__dirname, "..", "manager", "index.html"));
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
  // folded (minimised) or locked: let the display sleep; the game keeps farming. Restored:
  // ask for it again only for a slot whose AUTO is still on.
  managerWin.on("minimize", () => { try { releaseAllScreenAwake(); } catch { /* ignore */ } });
  managerWin.on("restore", () => { try { restoreAllScreenAwake(); } catch { /* ignore */ } });
  managerWin.on("close", () => { if (!store.quitting) { store.quitting = true; app.quit(); } });
  managerWin.on("closed", () => { managerWin = null; setManagerWin(null); });
  setManagerWin(managerWin);
  log("manager.open", {});
}

module.exports = { createManager };
