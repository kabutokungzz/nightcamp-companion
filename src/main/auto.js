"use strict";

// The game own AUTO controls: the switch, the emergency drink, the support defend switch,
// the AUTO settings and the sell round. Every write goes through the game own API.
const { slots, slotState, saveState } = require("./store");
const { log, warn } = require("./log");
const { withTimeout } = require("./util");
const { broadcast } = require("./snapshot");

async function applyMode(n, mode) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return false;
  try {
    const r = await withTimeout(s.win.webContents.executeJavaScript(
      `(() => {
        const A = window.NC && NC.Auto, S = A && A.set;
        if (!S) return "unsupported";
        S.mode = ${JSON.stringify(mode)};
        if (A.saveSet) A.saveSet();
        return S.mode;
      })()`, true), 4000);
    log("slot.defend.mode", { slot: n, mode, result: r });
    return r === mode;
  } catch (e) {
    warn("slot.defend.failed", { slot: n, error: String(e && e.message) });
    return false;
  }
}

function setDefend(n, on) {
  const st = slotState(n);
  st.defend = !!on;
  st.defendPaused = false;
  if (on) st.pendingSupport = false; // turning it back on cancels a queued restore
  saveState();
  log("slot.defend", { slot: n, on: !!on });
  if (!on && st.defendOn) {
    st.defendOn = false;
    const s = slots.get(n);
    if (s && s.win && !s.win.isDestroyed()) applyMode(n, "support");
    else st.pendingSupport = true; // the next open puts the game back in support mode
    saveState();
  }
  broadcast();
}

function maybeDefend(s) {
  const st = slotState(s.n);
  const h = s.status && s.status.hero;
  const a = h && h.autoSet;
  // the owner turned it off: drop our memory, nothing else
  if (!st.defend) { if (st.defendOn) { st.defendOn = false; saveState(); } return; }
  // nothing plays when the game's AUTO is off: no mode switching behind a manual session
  if (!h || !h.auto) return;
  // a transient drop (reconnecting/syncing/channel) must NOT clear the switch: keep it for the next tick
  if (!a || s.status.kind !== "game" || !s.status.online) return;
  const party = a.party || [];
  if (!party.length) return;
  const target = (a.supLock && party.find((p) => p.key === a.supLock)) || party.find((p) => p.leader) || null;
  if (!target || !target.map) return;
  const away = target.map !== (s.status.mapId || "");
  // our switch is active only while the game is in farm mode; anything else is the owner's choice
  if (st.defendOn && a.mode !== "farm") { st.defendOn = false; st.defendPaused = true; }
  if (!away) st.defendPaused = false;
  if (!st.defendOn && a.mode !== "support") return; // the owner farms by hand: leave it alone
  if (st.defendPaused) return; // the owner picked support by hand while the friend is away
  if (st.defendBusy) return;
  if (away === !!st.defendOn) return;
  st.defendBusy = true;
  const mode = away ? "farm" : "support";
  applyMode(s.n, mode).then((ok) => {
    if (!ok) return;
    st.defendOn = away;
    saveState();
    log("slot.defend.switch", { slot: s.n, mode: mode, friend: target.name, map: target.map });
  }).finally(() => { st.defendBusy = false; });
}

async function setAuto(n, on) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return false;
  let ok = false;
  try {
    const r = await withTimeout(s.win.webContents.executeJavaScript(
      `(() => {
        const A = window.NC && NC.Auto, g = window.NC && NC.game;
        if (!A || !g || typeof A.toggle !== "function") return "unsupported";
        if (!!A.on === ${on ? "true" : "false"}) return "already";
        if (typeof A.byHand === "function") A.byHand(g);
        else A.toggle(g);
        return !!A.on;
      })()`, true), 4000);
    ok = r === true || r === "already";
    log("slot.auto", { slot: n, on: !!on, result: r });
  } catch (e) { warn("slot.auto.failed", { slot: n, error: String(e && e.message) }); }
  broadcast();
  return ok;
}

function setSafety(n, on) {
  const st = slotState(n);
  st.safety = !!on;
  saveState();
  log("slot.safety", { slot: n, on: !!on });
  broadcast();
}

// AUTO's mode, support target and the farm/timer switches — all of them the game's own SET
async function setAutoCfg(n, cfg) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed() || !cfg || typeof cfg !== "object") return;
  const patch = {};
  if (cfg.mode === "support" || cfg.mode === "farm") patch.mode = cfg.mode;
  if (typeof cfg.supFight === "boolean") patch.supFight = cfg.supFight;
  if (typeof cfg.supLock === "string") patch.supLock = cfg.supLock.slice(0, 80);
  if (cfg.farm && typeof cfg.farm === "object") {
    const f = cfg.farm, out = {};
    for (const k of ["boss", "loot", "rest", "flee", "retaliate", "share", "group", "skills", "skillOnly", "rise", "questIn", "stand", "warpOut", "frenzy", "cycleBlade"]) if (typeof f[k] === "boolean") out[k] = f[k];
    if (f.range === "map" || f.range === "near") out.range = f.range;
    if (Number.isFinite(f.radius)) out.radius = Math.max(200, Math.min(2000, Math.round(f.radius / 100) * 100));
    if (f.lootWhen === "fight" || f.lootWhen === "near") out.lootWhen = f.lootWhen;
    if (Number.isFinite(f.hpPot) && f.hpPot >= 0 && f.hpPot <= 1) out.hpPot = Math.round(f.hpPot * 20) / 20;
    if (Number.isFinite(f.spPot) && f.spPot >= 0 && f.spPot <= 1) out.spPot = Math.round(f.spPot * 20) / 20;
    if (Object.keys(out).length) patch.farm = out;
  }
  if (cfg.stop && typeof cfg.stop === "object") {
    const st = cfg.stop, out = {};
    if (typeof st.on === "boolean") out.on = st.on;
    if (st.mode === "after" || st.mode === "at") out.mode = st.mode;
    if ([0.5, 1, 1.5, 2, 3, 4, 6, 8, 12].includes(st.hours)) out.hours = st.hours;
    if (Number.isFinite(st.at)) out.at = Math.max(0, Math.min(1425, Math.round(st.at / 15) * 15));
    if (st.end === "camp" || st.end === "here") out.end = st.end;
    if (Object.keys(out).length) patch.stop = out;
  }
  if (cfg.hop && typeof cfg.hop === "object") {
    const h = cfg.hop, out = {};
    if (typeof h.on === "boolean") out.on = h.on;
    if ([1, 2, 3, 4].includes(h.n)) out.n = h.n;
    if (Object.keys(out).length) patch.hop = out;
  }
  if (cfg.low && typeof cfg.low === "object") {
    const l = cfg.low, out = {};
    if (typeof l.on === "boolean") out.on = l.on;
    if ([0.1, 0.15, 0.2, 0.25, 0.3, 0.4].includes(l.at)) out.at = l.at;
    if (Object.keys(out).length) patch.low = out;
  }
  if (cfg.fall && typeof cfg.fall === "object") {
    const f = cfg.fall, out = {};
    if (typeof f.on === "boolean") out.on = f.on;
    if ([0, 15, 30, 60].includes(f.again)) out.again = f.again;
    if (Object.keys(out).length) patch.fall = out;
  }
  if (cfg.tix && typeof cfg.tix === "object") {
    const t = cfg.tix, out = {};
    for (const k of ["exp", "job", "drop"]) if (typeof t[k] === "boolean") out[k] = t[k];
    if (Object.keys(out).length) patch.tix = out;
  }
  if (cfg.sup && typeof cfg.sup === "object") {
    const p = cfg.sup, out = {};
    if (["close", "mid", "far"].includes(p.dist)) out.dist = p.dist;
    if ([0.5, 0.7, 0.9].includes(p.heal)) out.heal = p.heal;
    if (typeof p.warp === "boolean") out.warp = p.warp;
    if (typeof p.pay === "boolean") out.pay = p.pay;
    if (Object.keys(out).length) patch.sup = out;
  }
  if (cfg.spot && typeof cfg.spot === "object" && typeof cfg.spot.go === "boolean") patch.spot = { go: cfg.spot.go };
  if (cfg.stuck && typeof cfg.stuck === "object") {
    const st = cfg.stuck, out = {};
    if (typeof st.on === "boolean") out.on = st.on;
    if ([2, 3, 5, 10, 15].includes(st.min)) out.min = st.min;
    if (Object.keys(out).length) patch.stuck = out;
  }
  if (cfg.walkPot && typeof cfg.walkPot === "object") {
    const w = cfg.walkPot, out = {};
    if (typeof w.on === "boolean") out.on = w.on;
    if ([0.3, 0.4, 0.5, 0.6, 0.7].includes(w.at)) out.at = w.at;
    if (Object.keys(out).length) patch.walkPot = out;
  }
  if (cfg.hunt && typeof cfg.hunt === "object") {
    const h = cfg.hunt, out = {};
    if (typeof h.pull === "boolean") out.pull = h.pull;
    if ([3, 4, 6, 8, 10].includes(h.pack)) out.pack = h.pack;
    if (typeof h.lead === "boolean") out.lead = h.lead;
    if (Object.keys(out).length) patch.hunt = out;
  }
  if (cfg.nonstop && typeof cfg.nonstop === "object") {
    const ns = cfg.nonstop, out = {};
    for (const k of ["lock", "empty", "stuck", "death", "ready"]) if (typeof ns[k] === "boolean") out[k] = ns[k];
    if (Object.keys(out).length) patch.nonstop = out;
  }
  if (cfg.skillMode === "auto" || cfg.skillMode === "mine") patch.skillMode = cfg.skillMode;
  if (cfg.skillGap && typeof cfg.skillGap === "object") {
    const out = {};
    let n = 0;
    for (const k of Object.keys(cfg.skillGap)) {
      if (n >= 64) break;
      if (!/^[A-Za-z0-9_]{1,64}$/.test(k)) continue;
      const v = Number(cfg.skillGap[k]);
      if (!Number.isFinite(v) || v < 0 || v > 60) continue;
      out[k] = Math.round(v * 2) / 2;
      n++;
    }
    if (Object.keys(out).length) patch.skillGap = out;
  }
  if (cfg.loot && typeof cfg.loot === "object") {
    const l = cfg.loot, out = {};
    if (typeof l.on === "boolean") out.on = l.on;
    if ([0, 5, 10, 20, 50, 100, 200, 500, 1000].includes(l.minPrice)) out.minPrice = l.minPrice;
    if (["", "rare", "epic", "legend"].includes(l.gear)) out.gear = l.gear;
    if (typeof l.legendOnly === "boolean") out.legendOnly = l.legendOnly;
    if (Object.keys(out).length) patch.loot = out;
  }
  if (!Object.keys(patch).length) return true;
  try {
    const r = await withTimeout(s.win.webContents.executeJavaScript(
      `(() => {
        const A = window.NC && NC.Auto, S = A && A.set;
        if (!S) return "unsupported";
        const g = window.NC && NC.game;
        const hasCfg = !!(window.NC.AutoPremium && window.NC.AutoPremium.cfg);
        if (hasCfg && (!g || !g.player || !g.player.name)) return "noplayer";
        const P = ${JSON.stringify(patch)};
        if (P.mode) S.mode = P.mode;
        if (typeof P.supFight === "boolean") S.supFight = P.supFight;
        if (typeof P.supLock === "string") S.supLock = P.supLock;
        if (P.farm) {
          for (const k in P.farm) if (k !== "range" && k !== "radius") S[k] = P.farm[k];
          if (P.farm.range || P.farm.radius != null) {
            const mode = P.farm.range || S.range, rad = P.farm.radius != null ? P.farm.radius : S.radius;
            if (A.setRange && (mode !== S.range || rad !== S.radius)) A.setRange(NC.game, mode, rad);
            else { S.range = mode; S.radius = rad; }
          }
        }
        if (P.sup) {
          if (P.sup.dist) S.supDist = P.sup.dist;
          if (P.sup.heal != null) S.supHeal = P.sup.heal;
          if (typeof P.sup.warp === "boolean") S.supWarp = P.sup.warp;
          if (typeof P.sup.pay === "boolean") S.supPay = P.sup.pay;
        }
        if (A.saveSet) A.saveSet();
        const AP = window.NC && NC.AutoPremium;
        if (P.stop || P.hop || P.low || P.fall || P.tix || P.spot || P.stuck || P.walkPot || P.hunt || P.nonstop || P.skillMode || P.skillGap) {
          if (!AP || !AP.cfg || !AP.put) return "unsupported";
        }
        if (AP && AP.cfg && AP.put) {
          const C = AP.cfg();
          if (C) {
            if (P.stop) C.stop = Object.assign({ on: false, mode: "after", hours: 2, at: 360, end: "camp" }, C.stop, P.stop);
            if (P.hop) C.hop = Object.assign({ on: false, n: 2 }, C.hop, P.hop);
            if (P.low) C.low = Object.assign({ on: false, at: 0.2 }, C.low, P.low);
            if (P.fall) C.fall = Object.assign({ on: true, again: 0 }, C.fall, P.fall);
            if (P.tix) C.tix = Object.assign({ exp: false, job: false, drop: false }, C.tix, P.tix);
            if (P.spot) C.spot = Object.assign({}, C.spot, P.spot);
            if (P.stuck) C.stuck = Object.assign({ on: false, min: 5 }, C.stuck, P.stuck);
            if (P.walkPot) C.walkPot = Object.assign({ on: false, at: 0.5 }, C.walkPot, P.walkPot);
            if (P.hunt) C.hunt = Object.assign({ pull: false, pack: 4, lead: false }, C.hunt, P.hunt);
            if (P.nonstop) C.nonstop = Object.assign({ lock: false, empty: false, stuck: false, death: false, ready: false }, C.nonstop, P.nonstop);
            if (P.skillMode) C.skillMode = P.skillMode;
            if (P.skillGap) C.skillGap = Object.assign({}, C.skillGap, P.skillGap);
            // the game's own page turns these on with the nonstop switch; keep the same rule
            if (P.nonstop && P.nonstop.stuck) C.stuck = Object.assign({ on: false, min: 5 }, C.stuck, { on: true });
            if (P.nonstop && P.nonstop.death) C.fall = Object.assign({ on: true, again: 0 }, C.fall, { on: true });
            AP.put(C);
          }
        }
        if (P.loot) {
          const LF = window.NC && NC.LootFilter;
          // the filter is the server's: without the online module there is nothing to send,
          // and the other AUTO settings must still save
          if (LF && LF.get && LF.set) LF.set(Object.assign({}, LF.get(), P.loot));
        }
        return "ok";
      })()`, true), 5000);
    log("slot.autocfg", { slot: n, cfg: patch, result: r });
    return r === "ok";
  } catch (e) { warn("slot.autocfg.failed", { slot: n, error: String(e && e.message) }); return false; }
}

function maybeSafety(s) {
  const st = slotState(s.n);
  if (!st.safety) return;
  if (!s.win || s.win.isDestroyed() || s.win.webContents.isDestroyed()) return;
  const h = s.status && s.status.hero;
  if (!h || s.status.kind !== "game" || !s.status.online || h.dead || h.sit) return;
  // the emergency drink belongs to AUTO; with AUTO off a manual session is not touched
  if (!h.auto) return;
  const now = Date.now();
  if (now - (s.lastDrink || 0) < 2600) return;
  if (now - (s.lastTry || 0) < 1800) return;
  if (s.safetyBusy) return;
  const red = h.potTotal ? h.potTotal.red | 0 : 0;
  const blue = h.potTotal ? h.potTotal.blue | 0 : 0;
  let color = "";
  if (h.hpPct <= 40 && red > 0) color = "red";
  else if (h.spPct <= 20 && blue > 0) color = "blue";
  if (!color) return;
  s.lastTry = now;
  s.safetyBusy = true;
  withTimeout(s.win.webContents.executeJavaScript(
    `(() => {
      const NC = window.NC;
      if (!NC || !NC.drinkPotion) return false;
      return !!NC.drinkPotion(NC.game, NC.game.player, ${JSON.stringify(color)});
    })()`, true), 4000)
    .then((ok) => {
      if (ok) {
        s.lastDrink = Date.now();
        log("slot.safety.drink", { slot: s.n, color: color, hp: h.hpPct, sp: h.spPct });
      }
    })
    .catch(() => { /* the next probe tries again */ })
    .finally(() => { s.safetyBusy = false; });
}

// the AUTO sell round's settings (weight line, repair, potion refill, what gear may go)
const GEAR_GROUPS = ["weapon", "hat", "top", "pants", "cape", "shield", "acc", "glasses"];
const GEAR_VALUES = ["", "common", "rare", "epic", "legend"];
async function setSellCfg(n, p) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed() || !p || typeof p !== "object") return;
  const patch = {};
  if (typeof p.on === "boolean") patch.on = p.on;
  if (Number.isFinite(p.at)) {
    const atPct = p.at > 0 && p.at <= 1 ? p.at * 100 : p.at; // the panel sends a fraction, the old form a percent
    patch.at = Math.max(40, Math.min(90, Math.round(atPct / 5) * 5)) / 100;
  }
  if (typeof p.atCamp === "boolean") patch.atCamp = p.atCamp;
  if (typeof p.fix === "boolean") patch.fix = p.fix;
  if (Number.isFinite(p.fixAt)) {
    const fp = p.fixAt > 0 && p.fixAt <= 1 ? p.fixAt * 100 : p.fixAt;
    if ([10, 20, 30, 50].includes(Math.round(fp))) patch.fixAt = Math.round(fp) / 100;
  }
  if (typeof p.keepLuck === "boolean") patch.keepLuck = p.keepLuck;
  if (typeof p.slots === "boolean") patch.slots = p.slots;
  if (typeof p.store === "boolean") patch.store = p.store;
  if (typeof p.noJob === "boolean") patch.noJob = p.noJob;
  if ([0, 5, 10, 20, 30].includes(p.lvBelow)) patch.lvBelow = p.lvBelow;
  if (p.rowsBy && typeof p.rowsBy === "object") {
    const rows = {};
    for (const g of GEAR_GROUPS) {
      const n = Number(p.rowsBy[g]);
      if (!Number.isFinite(n)) continue;
      rows[g] = Math.max(g === "weapon" ? 2 : 1, Math.min(5, Math.round(n)));
    }
    if (Object.keys(rows).length) patch.rowsBy = rows;
  }
  if (p.xgrp && typeof p.xgrp === "object") {
    const xg = {};
    for (const g of ["opt", "polish", "rune", "card"]) {
      if (p.xgrp[g] === "sell" || p.xgrp[g] === "") xg[g] = p.xgrp[g];
    }
    if (Object.keys(xg).length) patch.xgrp = xg;
  }
  if (typeof p.matAuto === "boolean") patch.matAuto = p.matAuto;
  if ([0, 5, 10, 20, 50, 100, 200, 500, 1000].includes(p.matPrice)) patch.matPrice = p.matPrice;
  // the game turns matAuto off whenever a price line or per-material rules are set; asking for
  // both in one patch would come back changed and read like a failed save
  if (patch.matAuto === true && patch.matPrice > 0) delete patch.matAuto;
  if (typeof p.buy === "boolean") patch.buy = p.buy;
  if (Number.isFinite(p.red)) patch.red = Math.max(0, Math.min(300, Math.round(p.red / 10) * 10));
  if (Number.isFinite(p.blue)) patch.blue = Math.max(0, Math.min(300, Math.round(p.blue / 10) * 10));
  if (["auto", "s", "m", "l"].includes(p.redSize)) patch.redSize = p.redSize;
  if (["auto", "s", "m", "l"].includes(p.blueSize)) patch.blueSize = p.blueSize;
  if (p.gearBy && typeof p.gearBy === "object") {
    patch.gearBy = {};
    for (const g of GEAR_GROUPS) if (GEAR_VALUES.includes(p.gearBy[g])) patch.gearBy[g] = p.gearBy[g];
  }
  if (!Object.keys(patch).length) return;
  try {
    const r = await withTimeout(s.win.webContents.executeJavaScript(
      `(() => {
        const AP = window.NC && NC.AutoPremium;
        const g = window.NC && NC.game;
        if (!g || !g.player || !g.player.name) return "noplayer";
        const C = AP && AP.cfg ? AP.cfg() : null;
        if (!C || !C.sell) return "unsupported";
        const P = ${JSON.stringify(patch)};
        for (const k in P) if (k !== "gearBy" && k !== "rowsBy" && k !== "xgrp") C.sell[k] = P[k];
        if (P.gearBy) C.sell.gearBy = Object.assign({}, C.sell.gearBy, P.gearBy);
        if (P.rowsBy) C.sell.rowsBy = Object.assign({}, C.sell.rowsBy, P.rowsBy);
        if (P.xgrp) {
          C.sell.xgrp = Object.assign({}, C.sell.xgrp);
          for (const g in P.xgrp) {
            if (P.xgrp[g] === "sell") C.sell.xgrp[g] = "sell";
            else delete C.sell.xgrp[g];
          }
        }
        AP.put(C);
        // the game re-derives matAuto from matPrice/mats: return what it kept, not what we asked
        const A = AP.cfg ? AP.cfg() : null;
        return { on: !!C.sell.on, at: C.sell.at, matAuto: A && A.sell ? !!A.sell.matAuto : null };
      })()`, true), 5000);
    log("slot.sellcfg", { slot: n, patch: patch, result: r });
    if (!r || typeof r !== "object") return false;
    // a tick the game drops (a price line or per-material rules) is logged, but the rest saved
    if (patch.matAuto != null && r.matAuto != null && r.matAuto !== patch.matAuto) {
      warn("slot.sellcfg.matAuto", { slot: n, asked: patch.matAuto, kept: r.matAuto });
    }
    return true;
  } catch (e) { warn("slot.sellcfg.failed", { slot: n, error: String(e && e.message) }); return false; }
}

// the game's own Screen Wake Lock: AUTO asks for it while farming, so the display never
// sleeps. This releases the game's reason without stopping AUTO (the screen may sleep);
// the probe shows the real state, and the manager can release/restore it.
async function setScreenAwake(n, on) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return false;
  try {
    const r = await withTimeout(s.win.webContents.executeJavaScript(
      `(() => {
        const W = window.NC && NC.ScreenAwake;
        if (!W || !W.setReason) return "unsupported";
        W.setReason("auto-farm", ${on ? "true" : "false"});
        return "ok";
      })()`, true), 3000);
    log("slot.screenawake", { slot: n, on: !!on, result: r });
    return r === "ok";
  } catch (e) {
    warn("slot.screenawake.failed", { slot: n, on: !!on, error: String(e && e.message) });
    return false;
  }
}

function releaseAllScreenAwake() {
  for (const s of slots.values()) {
    if (s && s.win && !s.win.isDestroyed()) setScreenAwake(s.n, false).catch(() => { /* closing */ });
  }
  log("screenawake.release_all", {});
}

function restoreAllScreenAwake() {
  for (const s of slots.values()) {
    // a parked/power-saved screen was released on purpose; a return to the manager must not
    // switch the display back on for it
    if (s && s.parked) continue;
    if (s && s.status && s.status.psave) continue;
    if (s && s.win && !s.win.isDestroyed() && s.status && s.status.hero && s.status.hero.auto) {
      setScreenAwake(s.n, true).catch(() => { /* not in a page */ });
    }
  }
  log("screenawake.restore_all", {});
}

// the saved farm spot: the game's own saveSpot/goSpot, or a clear through cfg()/put().
// Needs a live hero and the pack; nothing is invented when the page is not ready.
async function spotAction(n, action) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return false;
  if (!["save", "clear", "go"].includes(action)) return false;
  try {
    const r = await withTimeout(s.win.webContents.executeJavaScript(
      `(() => {
        const AP = window.NC && NC.AutoPremium, g = window.NC && NC.game;
        if (!AP || !AP.cfg || !AP.put || !g || !g.player) return "noplayer";
        if (!AP.has || !AP.has()) return "nopack";
        if (${JSON.stringify(action)} === "save") return AP.saveSpot && AP.saveSpot(g) ? "ok" : "refused";
        if (${JSON.stringify(action)} === "clear") {
          const c = AP.cfg();
          c.spot = { map: "", x: 0, y: 0, go: false };
          AP.put(c);
          return "ok";
        }
        return AP.goSpot && AP.goSpot(g, true) ? "ok" : "refused";
      })()`, true), 5000);
    log("slot.spot", { slot: n, action, result: r });
    return r === "ok";
  } catch (e) {
    warn("slot.spot.failed", { slot: n, action, error: String(e && e.message) });
    return false;
  }
}

// the game's own AUTO อาชีพเสริม (NC.QuestAuto): status is read by the probe; here the
// manager may open the official life book or stop the round. It never starts a round of its
// own: the game/servers decide what life work is allowed (pack, quest goal, daily limit).
async function lifeAction(n, action) {
  const s = slots.get(n);
  if (!s || !s.win || s.win.isDestroyed()) return false;
  if (action !== "open" && action !== "stop") return false;
  try {
    const r = await withTimeout(s.win.webContents.executeJavaScript(
      `(() => {
        const NC = window.NC || {};
        if (${JSON.stringify(action)} === "open") {
          if (NC.HUD && NC.HUD.panel) { NC.HUD.panel("life", true); return "ok"; }
          if (NC.SQ && NC.SQ.open) { NC.SQ.open("life"); return "ok"; }
          return "unsupported";
        }
        const QA = NC.QuestAuto;
        if (!QA || !QA.stop) return "unsupported";
        QA.stop("companion");
        return "ok";
      })()`, true), 4000);
    log("slot.life", { slot: n, action, result: r });
    return r === "ok";
  } catch (e) {
    warn("slot.life.failed", { slot: n, action, error: String(e && e.message) });
    return false;
  }
}

module.exports = { applyMode, setDefend, maybeDefend, setAuto, setSafety, setAutoCfg, maybeSafety, setSellCfg, spotAction, setScreenAwake, releaseAllScreenAwake, restoreAllScreenAwake, lifeAction };
