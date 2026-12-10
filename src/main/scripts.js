"use strict";

// Read-only scripts injected into a game page. PROBE_JS returns only values the player
// can already see on screen; SNAP_JS keeps the tab storage of a sleeping slot.
const PROBE_JS = `(() => {
  const NC = window.NC || null;
  const g = NC && NC.game || null;
  const p = g && g.player || null;
  const q = (s) => document.querySelector(s);
  const txt = (el) => el ? String(el.textContent || "").replace(/\\s+/g, " ").trim() : "";
  const shown = (el) => !!el && el.getClientRects().length > 0;
  const out = {
    href: location.href, ready: !!NC, at: Date.now(),
    lobby: false, login: false, intro: false, inHud: false, account: "",
    net: (NC && NC.Online && NC.Online.status) || "", online: false,
    badge: "", badgeBad: false, hero: null, map: ""
  };
  const accName = q(".cs-acct .cs-acct-name"), accBox = q(".cs-acct");
  const accText = accBox && !accBox.hidden ? txt(accName) : "";
  const signedOut = /ยังไม่ได้เข้าสู่ระบบ|Not signed in/.test(accText);
  if (accText && !signedOut) out.account = accText.replace(/^(บัญชี|Account)\\s*:\\s*/i, "").trim();
  const intro = q("#intro");
  out.intro = shown(intro) && !intro.classList.contains("out");
  out.lobby = shown(q(".cs-root"));
  out.login = signedOut || (!out.account && shown(q(".cs-login"))) || shown(q(".cs-keybox"));
  const form = q(".cs-form");
  if (shown(form)) out.login = true;
  const hud = q("#hud");
  out.inHud = !!(hud && hud.children.length > 0);
  const badge = q("#hud > .ol-badge");
  if (badge) {
    out.badge = txt(badge).slice(0, 120);
    out.badgeBad = badge.classList.contains("bad") || badge.classList.contains("wait");
  }
  out.online = out.net === "online";
  out.mobileOn = !!(NC && NC.Mobile && NC.Mobile.on);
  out.psave = !!(NC && NC.PowerSave && NC.PowerSave.on);
  out.gfx = (NC && NC.Gfx && NC.Gfx.S && NC.Gfx.S.mode) || "";
  const abs = (u) => { try { return u ? new URL(String(u), document.baseURI).href : ""; } catch (e) { return ""; } };
  // the hero is read whenever the game has one, online or not: a reconnecting screen keeps its
  // last hero (kind "game", online false -> the manager's ออฟไลน์ badge) instead of dropping it
  if (!out.lobby && !out.login && !out.intro && p && NC.HudView && typeof NC.HudView.hero === "function") {
    try {
      const h = NC.HudView.hero(p);
      let weight = null;
      try {
        const L = NC.Weight && typeof NC.Weight.of === "function" ? NC.Weight.of(p) : null;
        if (L) weight = { w: L.w, cap: L.cap, pct: L.pct, band: L.band, note: (NC.Weight.BAND_NOTES || [])[L.band] || "" };
      } catch (e) { /* the hero still shows */ }
      let dur = [];
      try {
        const du = (NC.OnlineWorld && NC.OnlineWorld.snap && NC.OnlineWorld.snap.self && NC.OnlineWorld.snap.self.dur) || null;
        if (du) dur = Object.keys(du).map(function (k) { return { slot: k, v: Math.max(0, Math.min(100, Math.round(du[k]))) }; })
          .sort(function (a, b) { return a.v - b.v; });
      } catch (e) { /* the hero still shows */ }
      let skills = [], pots = [], buffs = [];
      try {
        skills = NC.HudView.slots(p).map(function (s) {
          const sid = (NC.skillForKey ? NC.skillForKey(p, s.k) : "") || "";
          return { k: s.k, id: sid, name: s.name || "", icon: abs(s.icon), cd: s.cd | 0, cdText: s.cdText || "", lv: s.lv || "", empty: !!s.empty, ult: !!s.ult };
        });
      } catch (e) { /* no skill bar */ }
      try {
        pots = [1, 2, 3, 4].map(function (n) {
          const x = NC.HudView.pot(p, n) || {};
          return { n: n, name: x.name || "", icon: abs(x.icon), count: x.count | 0, cd: x.cd | 0, empty: !!x.empty };
        });
      } catch (e) { /* no bottles */ }
      try {
        buffs = (NC.HudBuffs ? NC.HudBuffs.list(p) : []).map(function (b) {
          return { k: b.k, kind: b.kind || "", icon: abs(b.icon), t: b.t || "", title: b.title || "", bad: !!b.bad };
        });
      } catch (e) { /* no buffs row */ }
      let autoSet = null;
      try {
        const A = NC.Auto && NC.Auto.set;
        if (A) {
          const C = NC.AutoPremium && NC.AutoPremium.cfg ? NC.AutoPremium.cfg() : null;
          const S = (C && C.sell) || null;
          let party = [];
          try {
            const pn = NC.PartyNet;
            if (pn && pn.others) {
              const lead = pn.roster && pn.roster() ? pn.roster().lead : null;
              for (const k of pn.others()) {
                const w = pn.where ? pn.where(k) : null;
                party.push({
                  key: String(k),
                  name: (pn.nameOf ? pn.nameOf(k) : String(k)) || String(k),
                  leader: lead === k,
                  map: (w && w.map) || "",
                  here: !!(w && w.map && g && w.map === g.mapId)
                });
              }
            }
          } catch (e) { /* no party */ }
          autoSet = {
            on: S ? !!S.on : false, fix: S ? !!S.fix : false, fixAt: S ? Math.round((S.fixAt || 0) * 100) : 0,
            buy: S ? !!S.buy : false, red: S ? (S.red | 0) : 0, blue: S ? (S.blue | 0) : 0, atCamp: S ? !!S.atCamp : false,
            at: S && typeof S.at === "number" ? S.at : null,
            mode: A.mode === "support" ? "support" : "farm", supFight: !!A.supFight, supLock: A.supLock || "",
            supportJob: !!(NC.AutoSupport && NC.AutoSupport.supportJob ? NC.AutoSupport.supportJob(p.job) : (NC.isSupportJob && NC.isSupportJob(p.job))),
            hasPack: !!(NC.AutoPremium && NC.AutoPremium.days ? NC.AutoPremium.days() > 0 : (NC.AutoPremium && NC.AutoPremium.has && NC.AutoPremium.has())),
            party: party,
            sell: S ? {
              on: !!S.on, at: S.at, atCamp: !!S.atCamp, fix: !!S.fix, fixAt: S.fixAt, keepLuck: !!S.keepLuck,
              matAuto: !!S.matAuto, matPrice: S.matPrice | 0, buy: !!S.buy, red: S.red | 0, blue: S.blue | 0,
              redSize: S.redSize || "auto", blueSize: S.blueSize || "auto", gearBy: S.gearBy || {},
              slots: !!S.slots, store: !!S.store, noJob: !!S.noJob, lvBelow: S.lvBelow | 0,
              rowsBy: S.rowsBy || {}, xtra: S.xtra || {}, xgrp: S.xgrp || {}
            } : null,
            rules: (function () {
              const R = NC.AutoPremium && NC.AutoPremium.RULES;
              if (!R) return null;
              return {
                sellAt: { min: R.sellAt.min, max: R.sellAt.max, step: R.sellAt.step },
                fixAt: R.fixAt, potSize: R.potSize, potMax: R.potMax, potStepN: R.potStepN, priceSteps: R.priceSteps,
                groups: (R.groups || []).map(function (g) { return [g[0], g[1]]; }), sellGear: R.sellGear
              };
            })(),
            farm: {
              boss: !!A.boss, loot: !!A.loot, rest: !!A.rest, flee: !!A.flee, retaliate: !!A.retaliate,
              share: !!A.share, group: !!A.group, skills: !!A.skills, skillOnly: !!A.skillOnly, rise: !!A.rise,
              questIn: !!A.questIn, stand: !!A.stand, warpOut: !!A.warpOut, frenzy: !!A.frenzy, cycleBlade: !!A.cycleBlade,
              range: A.range === "near" ? "near" : "map", radius: A.radius | 0, lootWhen: A.lootWhen === "near" ? "near" : "fight",
              hpPot: Number(A.hpPot) || 0, spPot: Number(A.spPot) || 0
            },
            stop: C && C.stop ? { on: !!C.stop.on, mode: C.stop.mode === "at" ? "at" : "after", hours: C.stop.hours, at: C.stop.at, end: C.stop.end === "here" ? "here" : "camp" } : null,
            hop: C && C.hop ? { on: !!C.hop.on, n: C.hop.n } : null,
            low: C && C.low ? { on: !!C.low.on, at: C.low.at } : null,
            fall: C && C.fall ? { on: !!C.fall.on, again: C.fall.again } : null,
            tix: C && C.tix ? { exp: !!C.tix.exp, job: !!C.tix.job, drop: !!C.tix.drop } : null,
            spot: C && C.spot ? {
              map: C.spot.map || "", x: C.spot.x | 0, y: C.spot.y | 0, go: !!C.spot.go,
              name: (C.spot.map && NC.MAPS && NC.MAPS[C.spot.map] && NC.MAPS[C.spot.map].name) || C.spot.map || ""
            } : null,
            stuck: C && C.stuck ? { on: !!C.stuck.on, min: C.stuck.min } : null,
            walkPot: C && C.walkPot ? { on: !!C.walkPot.on, at: C.walkPot.at } : null,
            hunt: C && C.hunt ? { pull: !!C.hunt.pull, pack: C.hunt.pack, lead: !!C.hunt.lead } : null,
            nonstop: C && C.nonstop ? {
              lock: !!C.nonstop.lock, empty: !!C.nonstop.empty, stuck: !!C.nonstop.stuck,
              death: !!C.nonstop.death, ready: !!C.nonstop.ready
            } : null,
            skillMode: C && C.skillMode === "mine" ? "mine" : "auto",
            skillGap: C && C.skillGap ? C.skillGap : {},
            skillOrder: C && Array.isArray(C.skillOrder) ? C.skillOrder : [],
            loot: (function () { try { const LF = NC.LootFilter; return LF && LF.get ? LF.get() : null; } catch (e) { return null; } })(),
            life: (function () {
              try {
                const L = NC.Life, QA = NC.QuestAuto, pl = p;
                const skills = [];
                if (L && L.SKILLS && pl) for (const k of Object.keys(L.SKILLS)) {
                  const S = L.SKILLS[k] || {};
                  skills.push({ k: k, name: S.name || k, lv: L.lvOf ? (L.lvOf(pl, k) | 0) : 0 });
                }
                const q = QA ? {
                  on: !!QA.on,
                  note: String(QA.note || ""),
                  life: QA.life ? {
                    skill: QA.life.skill || "", skillName: QA.life.skillName || "",
                    name: QA.life.name || "", got: Number(QA.life.got) || 0, n: Number(QA.life.n) || 0
                  } : null
                } : null;
                return { quest: q, skills: skills };
              } catch (e) { return null; }
            })(),
            sup: { dist: A.supDist || "mid", heal: Number(A.supHeal) || 0.7, warp: A.supWarp !== false, pay: !!A.supPay }
          };
        }
      } catch (e) { /* the hero still shows */ }
      let wake = null;
      try { const W = NC.ScreenAwake; if (W && W.getState) wake = W.getState(); } catch (e) { /* older client */ }
      out.hero = {
        name: h.name, job: h.job, lv: h.lv, jobLv: h.jobLv,
        hp: h.hp, maxHp: h.maxHp, sp: h.sp, maxSp: h.maxSp,
        hpPct: Math.round(h.hpPct * 10) / 10, spPct: Math.round(h.spPct * 10) / 10,
        xpPct: Math.round(h.xpPct * 10) / 10, xpText: h.xpText,
        jxpText: h.jxpText, coins: h.coins,
        coinsNum: Number(p.coins) || 0,
        auto: !!(NC.Auto && NC.Auto.on),
        wake: wake ? { active: !!wake.active, status: String(wake.status || ""), message: String(wake.message || "") } : null,
        dead: !!(p.dead > 0),
        sit: !!p.sit,
        ch: (NC.Online && ((NC.Online.snap && NC.Online.snap.channelId) || NC.Online.channelId)) || "",
        rtt: (NC.Online && NC.Online.rtt != null) ? Math.round(NC.Online.rtt) : null,
        pots: { red: p.potions | 0, blue: p.spPotions | 0 },
        potTotal: {
          red: (NC.POT && NC.POT.count) ? NC.POT.count(p, "red") : 0,
          blue: (NC.POT && NC.POT.count) ? NC.POT.count(p, "blue") : 0
        },
        weight: weight,
        dur: dur,
        skills: skills,
        bottles: pots,
        buffs: buffs,
        autoSet: autoSet
      };
    } catch (e) { out.hero = { error: String(e && e.message) }; }
  }
  try {
    const mid = g && (typeof g.mapId === "string" ? g.mapId : (g.mapId && g.mapId.id) || (typeof g.map === "string" ? g.map : ""));
    if (mid) out.map = (NC.MAPS && NC.MAPS[mid] && NC.MAPS[mid].name) || mid;
    out.mapId = mid || "";
  } catch (e) { /* ignore */ }
  return out;
})()`;

const SNAP_JS = `(() => {
  const ls = {}, ss = {};
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); ls[k] = localStorage.getItem(k); } } catch (e) {}
  try { for (let i = 0; i < sessionStorage.length; i++) { const k = sessionStorage.key(i); ss[k] = sessionStorage.getItem(k); } } catch (e) {}
  return { ls: ls, ss: ss };
})()`;

module.exports = { PROBE_JS, SNAP_JS };
