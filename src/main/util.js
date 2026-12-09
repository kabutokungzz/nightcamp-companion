"use strict";

// Small shared helpers: a deadline for page calls, the game-URL check and window bounds.
const { screen } = require("./electron");
const { GAME_ORIGIN } = require("./env");

// every call into a page has a deadline: a hung renderer must not hold an action forever
function withTimeout(p, ms) {
  let t = null;
  return Promise.race([
    p,
    new Promise((_, reject) => { t = setTimeout(() => reject(new Error("timeout")), ms || 5000); }),
  ]).finally(() => { if (t) clearTimeout(t); });
}

function allowNavigation(url) {
  try {
    const u = new URL(url);
    return u.origin === GAME_ORIGIN || /(^|\.)nightcamp\.app$/.test(u.hostname);
  } catch { return false; }
}

// the window's bounds, kept inside the display it will open on: a size saved on a bigger
// screen (or while maximised) must not open a small screen full-width
function fitBounds(x, y, w, h) {
  const width = Math.max(420, Math.round(Number(w) || 1280));
  const height = Math.max(360, Math.round(Number(h) || 800));
  try {
    const px = Number.isFinite(x) ? Math.round(x + width / 2) : 0;
    const py = Number.isFinite(y) ? Math.round(y + height / 2) : 0;
    const a = screen.getDisplayNearestPoint({ x: px, y: py }).workArea;
    const cw = Math.min(width, a.width);
    const ch = Math.min(height, a.height);
    let cx = Number.isFinite(x) ? Math.round(x) : a.x + Math.round((a.width - cw) / 2);
    let cy = Number.isFinite(y) ? Math.round(y) : a.y + Math.round((a.height - ch) / 2);
    cx = Math.max(a.x, Math.min(cx, a.x + a.width - cw));
    cy = Math.max(a.y, Math.min(cy, a.y + a.height - ch));
    return { x: cx, y: cy, width: cw, height: ch };
  } catch {
    return { width, height };
  }
}

module.exports = { withTimeout, allowNavigation, fitBounds };
