"use strict";

// companion-<day>.log + .jsonl. The switch lives in state.logging (a fresh install starts
// off); nothing secret is ever passed in here.
const path = require("node:path");
const fs = require("node:fs");
const { logDir } = require("./env");
const { state } = require("./store");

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

module.exports = { log, warn, logErr, writeLog, DAY, stamp };
