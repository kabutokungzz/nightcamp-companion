"use strict";

// The app's small persistent store: the state.json flags, the live slot map and the DPAPI
// credential cache. No Electron windows here, so every other module can read it.
const fs = require("node:fs");
const { MAX_SLOTS, stateFile, credsFile } = require("./env");

const state = { slots: {}, manager: null, notify: true };
const slots = new Map(); // n -> slot (the live BrowserWindow + its runtime flags)
const creds = {}; // slot -> { user, pass (DPAPI base64), at }

let saveTimer = null;
let quitting = false;
let quitLogged = false;

// slot -> { user, pass (DPAPI base64) }; the password never leaves this machine and is
// never written to the log
function loadCreds() {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(credsFile, "utf8")); } catch { raw = null; }
  for (const k of Object.keys(creds)) delete creds[k];
  if (raw && typeof raw === "object") Object.assign(creds, raw);
  return creds;
}

function saveCreds() {
  try { fs.writeFileSync(credsFile, JSON.stringify(creds)); } catch { /* ignore */ }
}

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
  try {
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  } catch (e) {
    // log.js reads this module, so it is required lazily only on the error path
    try { require("./log").warn("state.save.failed", { error: String(e && e.message) }); } catch { /* ignore */ }
  }
}

function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushState, 350);
}

function validSlot(n) {
  return Number.isInteger(n) && n >= 1 && n <= MAX_SLOTS;
}

module.exports = {
  state,
  slots,
  creds,
  validSlot,
  slotState,
  loadState,
  flushState,
  saveState,
  loadCreds,
  saveCreds,
  get quitting() { return quitting; },
  set quitting(v) { quitting = !!v; },
  get quitLogged() { return quitLogged; },
  set quitLogged(v) { quitLogged = !!v; },
};
