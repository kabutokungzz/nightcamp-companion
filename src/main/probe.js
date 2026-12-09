"use strict";

// Reading a slot, read-only: the page probe, the status it derives, the change events and
// the 2 s poll. Nothing here writes into the game.
const { PROBE_JS } = require("./scripts");
const { PROBE_TIMEOUT_MS } = require("./env");
const { slots } = require("./store");
const { log, warn, logErr } = require("./log");
const { trackStats } = require("./stats");
const { maybeNotify } = require("./notify");
const { broadcast } = require("./snapshot");
const { maybeSafety, maybeDefend } = require("./auto");

function deriveStatus(r) {
  if (!r) return { kind: "loading" };
  if (r.hero && !r.hero.error) {
    return {
      kind: "game", account: r.account, hero: r.hero, map: r.map || "", mapId: r.mapId || "",
      net: r.net, online: r.online, badge: r.badge, badgeBad: r.badgeBad, href: r.href,
      mobileOn: r.mobileOn, psave: r.psave, gfx: r.gfx,
    };
  }
  if (r.login) return { kind: "login", account: r.account, href: r.href };
  if (r.lobby) return { kind: "lobby", account: r.account, href: r.href };
  if (r.intro) return { kind: "intro", account: r.account, href: r.href };
  if (r.inHud && r.online) return { kind: "game", account: r.account, href: r.href, mapId: r.mapId || "", net: r.net, online: r.online, badge: r.badge, badgeBad: r.badgeBad, mobileOn: r.mobileOn, psave: r.psave, gfx: r.gfx };
  return { kind: "loading", account: r.account, href: r.href };
}

async function probeSlot(s) {
  if (s.probing) return;
  if (s.nextAt && Date.now() < s.nextAt) return;
  const win = s.win;
  if (!win || win.isDestroyed()) return;
  const wc = win.webContents;
  if (wc.isLoading()) {
    if (s.status.kind !== "loading" && s.status.kind !== "error") setStatus(s, { kind: "loading" });
    return;
  }
  const gen = s.probeGen || 0;
  s.probing = true;
  const t0 = Date.now();
  let tid = null;
  try {
    const r = await Promise.race([
      wc.executeJavaScript(PROBE_JS, false),
      new Promise((_, reject) => { tid = setTimeout(() => reject(new Error("probe timeout")), PROBE_TIMEOUT_MS); }),
    ]);
    if ((s.probeGen || 0) !== gen) return; // the page navigated while this read was in flight
    const next = deriveStatus(r);
    // a failed main-frame load leaves an error page with no NC at all: its answer looks like an
    // empty document. Keep the error (and the reason) until a real game document answers.
    const keepError = next.kind === "loading" && !r.ready && s.status && s.status.kind === "error";
    if (!keepError) setStatus(s, next);
    maybeSafety(s);
    maybeDefend(s);
    s.probeBackoff = 0;
    // a slow answer slows the polling of that screen only; a fast one keeps the 2 s tick
    s.nextAt = Date.now() - t0 > 1500 ? Date.now() + 6000 : 0;
  } catch (e) {
    if (String(e && e.message) === "probe timeout") {
      // the screen is busy, not broken: keep the last known status and back off further each time
      s.probeBackoff = Math.min((s.probeBackoff || 4000) * 2, 30000);
      if (!s.lastTimeout || Date.now() - s.lastTimeout > 60000) {
        warn("slot.probe.timeout", { slot: s.n, waited: PROBE_TIMEOUT_MS, backoff: s.probeBackoff });
        s.lastTimeout = Date.now();
      }
      s.nextAt = Date.now() + s.probeBackoff;
    } else if (s.status.kind !== "loading" && s.status.kind !== "error") {
      setStatus(s, { kind: "loading" });
    }
    // navigation in flight or a busy page: the next tick reads it again
  } finally {
    if (tid) clearTimeout(tid);
    s.probing = false;
  }
}

// a write should show on the card at once: read that screen again before the snapshot goes
// back, so a toggle or the safe-support preset is reported from what the game really has.
// A busy screen must not hold the click for the full probe timeout; its next tick updates.
async function refreshStatus(n) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return;
  for (let i = 0; i < 10 && s.probing; i++) await new Promise((r) => setTimeout(r, 100));
  s.nextAt = 0;
  await Promise.race([probeSlot(s), new Promise((r) => setTimeout(r, 2500))]);
}

function setStatus(s, next) {
  const prev = s.status || {};
  const prevAuto = JSON.stringify((prev.hero && prev.hero.autoSet) || null);
  const nextAuto = JSON.stringify((next.hero && next.hero.autoSet) || null);
  const changed = prev.kind !== next.kind
    || (prev.hero && next.hero && (prev.hero.lv !== next.hero.lv || prev.hero.name !== next.hero.name))
    || (!prev.hero && next.hero)
    || (!next.hero && prev.hero)
    || prev.account !== next.account
    || prev.online !== next.online
    || prev.badgeBad !== next.badgeBad
    || prev.psave !== next.psave
    || prev.mobileOn !== next.mobileOn
    || prev.gfx !== next.gfx
    || prevAuto !== nextAuto;
  s.status = next;
  try { trackStats(s, next); } catch { /* a stat line must never stop the probe */ }
  // event lines worth analysing later: deaths, AUTO, maps, low HP, worn gear, empty bottles
  try {
    const ph = prev.hero, nh = next.hero;
    if (ph && nh && next.kind === "game") {
      const who = { slot: s.n, hero: nh.name, heroLv: nh.lv };
      if (!ph.dead && nh.dead) log("slot.death", who);
      if (ph.dead && !nh.dead) log("slot.revive", who);
      if (!!ph.auto !== !!nh.auto) log("slot.auto.state", { ...who, on: !!nh.auto });
      if (prev.map !== next.map) log("slot.map", { ...who, map: next.map || "" });
      const low = 40, back = 50;
      if (!s.lowHp && nh.hpPct <= low) { s.lowHp = true; log("slot.hp.low", { ...who, hp: nh.hpPct }); }
      else if (s.lowHp && nh.hpPct >= back) { s.lowHp = false; log("slot.hp.back", { ...who, hp: nh.hpPct }); }
      const d0 = nh.dur && nh.dur[0] ? nh.dur[0].v : 100, dp = ph.dur && ph.dur[0] ? ph.dur[0].v : 100;
      if (d0 <= 0 && dp > 0) log("slot.dur.broken", { ...who, piece: nh.dur[0].slot });
      else if (d0 <= 20 && dp > 20) log("slot.dur.low", { ...who, piece: nh.dur[0].slot, v: d0 });
      const red = nh.bottles && nh.bottles[0] ? nh.bottles[0].count : null;
      const pred = ph.bottles && ph.bottles[0] ? ph.bottles[0].count : null;
      if (red === 0 && pred > 0) log("slot.potion.empty", { ...who, color: "red" });
    }
  } catch { /* a log line must never stop the probe */ }
  try { maybeNotify(s, prev, next); } catch { /* a toast must never stop the probe */ }
  if (changed) {
    if (next.kind === "game" && next.hero) {
      log("slot.status", { slot: s.n, kind: next.kind, account: next.account, hero: next.hero.name, heroLv: next.hero.lv, map: next.map, online: next.online, psave: !!next.psave, gfx: next.gfx || "", auto: next.hero.autoSet || null });
    } else if (next.kind === "error") {
      logErr("slot.status", { slot: s.n, kind: next.kind, error: next.error });
    } else {
      log("slot.status", { slot: s.n, kind: next.kind, account: next.account, online: next.online });
    }
  }
  // the values (HP/SP/EXP, RAM) reach the manager every tick; the log line above only on a change
  broadcast();
}

module.exports = { deriveStatus, probeSlot, refreshStatus, setStatus };
