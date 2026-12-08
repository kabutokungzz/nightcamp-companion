"use strict";

// Runs inside a game screen before the game's own scripts.
// Turns on the game's own mobile HUD switch (the same one as ESC > ตั้งค่า >
// ปุ่มแบบมือถือ) when the manager has that screen set to mobile. Nothing is
// spoofed: the flag is the game's user preference, read in js/mobile.js.
try {
  const arg = process.argv.find((a) => a.startsWith("--nc-mobile="));
  if (arg && arg.split("=")[1] === "1") localStorage.setItem("nightcamp.touch.v1", "on");
} catch {
  /* storage blocked before the origin is ready: the manager's toggle writes + reloads instead */
}
