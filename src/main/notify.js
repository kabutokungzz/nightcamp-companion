"use strict";

// Windows toasts: one per event, at most one of a kind per slot a minute. The body holds
// only what the card already shows (hero, map, HP); nothing secret ever goes in there.
// focusSlot is injected by main.js, so this module never needs the window code at load.
const { Notification, shell } = require("./electron");
const { state } = require("./store");
const { log, warn } = require("./log");

let focusSlotFn = () => {};
function setFocusSlot(fn) { focusSlotFn = typeof fn === "function" ? fn : () => {}; }

const NOTIFY_GAP_MS = 60000;
const liveNotes = new Set(); // a toast that is still on screen must not be collected

function notifySlot(s, kind, title, body) {
  try {
    if (!state.notify) return false;             // the owner's switch
    if (!s || !s.win || s.win.isDestroyed()) return false;
    if (s.parked) return false;                  // หลับ: the owner asked for quiet on that screen
    if (!Notification.isSupported()) {
      warn("notify.unsupported", { slot: s.n, kind });
      return false;
    }
    const now = Date.now();
    s.notifAt = s.notifAt || {};
    const last = Number(s.notifAt[kind]) || 0;
    if (now - last < NOTIFY_GAP_MS) {
      log("notify.rate", { slot: s.n, kind, waited: Math.round((now - last) / 1000) });
      return false;
    }
    s.notifAt[kind] = now;
    const note = new Notification({
      title: String(title || "Night Camp").slice(0, 120),
      body: String(body || "").slice(0, 240),
      silent: false,
    });
    liveNotes.add(note);
    note.on("close", () => liveNotes.delete(note));
    note.on("click", () => { liveNotes.delete(note); try { focusSlotFn(s.n); } catch { /* the card still opens it */ } });
    note.on("failed", (_e, err) => {
      liveNotes.delete(note);
      warn("notify.failed", { slot: s.n, kind, error: String(err || "").slice(0, 120) });
    });
    note.show();
    try { shell.beep(); } catch { /* no beep: the toast's own sound stays */ }
    log("notify.sent", { slot: s.n, kind });
    return true;
  } catch (e) {
    warn("notify.failed", { slot: s.n, kind, error: String(e && e.message).slice(0, 120) });
    return false;
  }
}

// the transitions the card already knows: online -> offline, alive -> dead, HP crossing 40 down
// (re-armed at 50). The flags move even with the switch off, so turning it back on never fires
// a toast for something that happened while it was quiet.
function maybeNotify(s, prev, next) {
  const p = prev || {}, n = next || {};
  const h = n.hero;
  if (!h || n.kind !== "game") return;
  if (s.notifyHero !== h.name) { s.notifyHero = h.name; s.notifyHpLow = false; }
  if (p.kind !== "game") return;
  const who = h.name || ("ช่อง " + s.n); // never the account (it can be an e-mail) in a toast
  const sameHero = !p.hero || (p.hero.name || "") === (h.name || "");
  // a map change (transferring/syncing/channel/...) is not a disconnect; a real drop is only
  // reported once it has lasted a few seconds
  const TRANSIENT = { connecting: 1, checking: 1, reconnecting: 1, syncing: 1, transferring: 1, channel: 1 };
  if (n.online) {
    s.offSince = 0;
  } else if (!TRANSIENT[n.net]) {
    if (!s.offSince) s.offSince = Date.now();
    if (Date.now() - s.offSince >= 4000) {
      notifySlot(s, "disconnect", "ช่อง " + s.n + " หลุดการเชื่อมต่อ", who + (n.map ? " · " + n.map : "") + " — กำลังลองต่อใหม่");
    }
  }
  if (sameHero && p.hero && !p.hero.dead && h.dead) {
    notifySlot(s, "death", who + " ตาย", "ช่อง " + s.n + (n.map ? " · " + n.map : "") + " — เปิดการ์ดช่อง " + s.n);
  }
  const pct = Number(h.hpPct);
  if (sameHero && Number.isFinite(pct) && !h.dead) {
    if (pct >= 50) s.notifyHpLow = false; // re-arm
    const was = p.hero ? Number(p.hero.hpPct) : NaN;
    if (!s.notifyHpLow && Number.isFinite(was) && was > 40 && pct <= 40) {
      s.notifyHpLow = true;
      const hp = Math.round(Number(h.hp) || 0), max = Math.round(Number(h.maxHp) || 0);
      notifySlot(s, "hp", "HP ต่ำ " + Math.round(pct) + "%", who + (max ? " · " + hp + "/" + max : "") + " · ช่อง " + s.n);
    }
  }
}

module.exports = { notifySlot, maybeNotify, setFocusSlot };
