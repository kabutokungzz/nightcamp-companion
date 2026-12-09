"use strict";

// Runs inside a game screen before the game's own scripts.
//  1. "มือถือ": sets the game's own mobile HUD switch (the same one as
//     ESC > ตั้งค่า > ปุ่มแบบมือถือ) to match the manager's toggle, on or off,
//     once per window. Nothing is spoofed: it is the game's user preference (js/mobile.js).
//  2. "หลับ/ปลุก": restores the tab storage a sleeping screen kept. sessionStorage
//     belongs to the window and is gone after the view was destroyed; localStorage
//     already lives in the partition, so only keys that are missing are filled
//     (never overwrite a newer token).
const fs = require("node:fs");

try {
  const prefArg = process.argv.find((a) => a.startsWith("--nc-pref="));
  const mobileArg = process.argv.find((a) => a.startsWith("--nc-mobile="));
  // The argv is fixed when the window is created, so it must not win on every document
  // load: once this window is open, ESC > ตั้งค่า > ปุ่มแบบมือถือ is the player's own choice
  // and has to survive a reload. sessionStorage belongs to the window and survives reloads
  // of the same origin, so it marks "the manager's pref was already put in place here".
  // --nc-pref is the parked (หลับ) restore: it is passed for one boot only.
  const APPLIED = "nc.touch.applied";
  let applied = false;
  try { applied = sessionStorage.getItem(APPLIED) === "1"; } catch { applied = false; }
  if (!applied) {
    let pref = "";
    if (prefArg) {
      const v = prefArg.split("=")[1];
      if (["on", "off", "auto"].includes(v)) pref = v;
    } else if (mobileArg) {
      const v = mobileArg.split("=")[1];
      if (v === "1") pref = "on";
      else if (v === "0") pref = "off";
    }
    if (pref) {
      localStorage.setItem("nightcamp.touch.v1", pref);
      try { sessionStorage.setItem(APPLIED, "1"); } catch { /* the next load re-applies once */ }
    }
  }
} catch {
  /* storage blocked before the origin is ready: the manager's switch writes + resizes instead */
}

try {
  const restoreArg = process.argv.find((a) => a.startsWith("--nc-restore="));
  if (restoreArg) {
    const data = JSON.parse(fs.readFileSync(restoreArg.slice("--nc-restore=".length), "utf8"));
    const ss = data && data.ss;
    const ls = data && data.ls;
    if (ss) for (const k in ss) { try { sessionStorage.setItem(k, ss[k]); } catch { /* blocked */ } }
    if (ls) for (const k in ls) { try { if (localStorage.getItem(k) == null) localStorage.setItem(k, ls[k]); } catch { /* blocked */ } }
  }
} catch {
  /* a missing or unreadable snapshot: the partition's own login still works */
}
