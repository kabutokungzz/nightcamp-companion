"use strict";

// Runs inside a game screen before the game's own scripts.
//  1. "มือถือ": turns on the game's own mobile HUD switch (the same one as
//     ESC > ตั้งค่า > ปุ่มแบบมือถือ) when the manager has that screen set to
//     mobile. Nothing is spoofed: it is the game's user preference (js/mobile.js).
//  2. "หลับ/ปลุก": restores the tab storage a sleeping screen kept. sessionStorage
//     belongs to the window and is gone after the view was destroyed; localStorage
//     already lives in the partition, so only keys that are missing are filled
//     (never overwrite a newer token).
const fs = require("node:fs");

try {
  const prefArg = process.argv.find((a) => a.startsWith("--nc-pref="));
  const mobileArg = process.argv.find((a) => a.startsWith("--nc-mobile="));
  if (prefArg) {
    const pref = prefArg.split("=")[1];
    if (["on", "off", "auto"].includes(pref)) localStorage.setItem("nightcamp.touch.v1", pref);
  } else if (mobileArg && mobileArg.split("=")[1] === "1") {
    localStorage.setItem("nightcamp.touch.v1", "on");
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
