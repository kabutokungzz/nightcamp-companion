"use strict";

// Constants, the game URL and every path the app writes to. Nothing here reads app state,
// so the rest of the main process can depend on it without a cycle.
const path = require("node:path");
const fs = require("node:fs");
const { app } = require("./electron");

const GAME_URL = (process.env.NC_GAME_URL || "https://play.nightcamp.app/").trim();
let GAME_ORIGIN = "https://play.nightcamp.app";
try { GAME_ORIGIN = new URL(GAME_URL).origin; } catch { console.error("[nc] bad NC_GAME_URL:", GAME_URL); }

const MAX_SLOTS = 2; // the game's own cap is 2 windows per machine, so the app is built for the same two
const POLL_MS = 2000;
const PROBE_TIMEOUT_MS = 12000; // a slow machine answers late; the card must not call that an error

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

module.exports = {
  GAME_URL,
  GAME_ORIGIN,
  MAX_SLOTS,
  POLL_MS,
  PROBE_TIMEOUT_MS,
  userData,
  logDir,
  sleepDir,
  stateFile,
  credsFile,
  statsFile,
};
