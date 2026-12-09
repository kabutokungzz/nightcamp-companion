"use strict";

// The object the manager window renders, built from the live slots and the state file.
// Check paths: Electron only. Windows come from windows.js, which calls broadcast().
const { app } = require("./electron");
const { MAX_SLOTS, GAME_URL, logDir } = require("./env");
const { state, slots, creds, slotState } = require("./store");

let managerWin = null;
function setManagerWin(win) { managerWin = win; }
function getManagerWin() { return managerWin; }

function snapshot() {
  const list = [];
  const mem = new Map();
  let totalMem = 0;
  try {
    for (const m of app.getAppMetrics()) {
      const mb = Math.round(((m.memory && m.memory.workingSetSize) || 0) / 1024);
      if (m.pid) mem.set(m.pid, mb);
      totalMem += mb;
    }
  } catch { /* metrics unavailable */ }
  for (let n = 1; n <= MAX_SLOTS; n++) {
    const s = slots.get(n);
    const st = slotState(n);
    let pid = 0;
    try { pid = s && s.win && !s.win.isDestroyed() ? s.win.webContents.getOSProcessId() : 0; } catch { pid = 0; }
    list.push({
      n,
      open: !!(s && s.win && !s.win.isDestroyed()),
      parked: !!(s && s.parked),
      mobile: !!st.mobile,
      asleep: !!st.asleep,
      safety: !!st.safety,
      defend: !!st.defend,
      defendOn: !!st.defendOn,
      savedUser: (creds[n] && creds[n].user) || "",
      memMB: (pid && mem.get(pid)) || 0,
      status: (s && s.status) || { kind: st.asleep ? "asleep" : "closed" },
    });
  }
  if (process.env.NC_FIXTURE === "1") fixture(list);
  return { app: { version: app.getVersion(), maxSlots: MAX_SLOTS, gameUrl: GAME_URL, logDir, memMB: totalMem, logging: !!state.logging, notify: state.notify !== false }, slots: list };
}

// A demo card for UI work without a login (NC_FIXTURE=1). Never runs in the shipped path.
function fixture(list) {
  const svg = (c, ch) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="12" fill="${c}"/><text x="32" y="43" font-size="30" text-anchor="middle" fill="#fff" font-family="sans-serif">${ch}</text></svg>`);
  const icons = [["#b45309", "Q"], ["#1d4ed8", "E"], ["#7c3aed", "R"], ["#b91c1c", "F"], ["#047857", "3"], ["#0e7490", "4"], ["#a16207", "5"], ["#9d174d", "6"]];
  const first = list[0];
  if (!first) return;
  first.open = true;
  first.parked = false;
  first.mobile = true;
  first.asleep = false;
  first.memMB = 1218;
  first.safety = true;
  first.status = {
    kind: "game", account: "demo@nightcamp.app", map: "ค่ายกลางป่า", online: true, badgeBad: false, badge: "",
    mobileOn: true, psave: false, gfx: "mid",
    hero: {
      name: "Apophis", job: "อัศวิน", lv: 86, jobLv: 40, hp: 12345, maxHp: 14320, sp: 800, maxSp: 900,
      hpPct: 86.2, spPct: 88.9, xpPct: 55.7, xpText: "55.73%", jxpText: "12.4%", coins: "1,234,567",
      auto: true, dead: false, sit: false, ch: "3", rtt: 41, pots: { red: 12, blue: 7 },
      autoSet: {
        on: true, fix: true, fixAt: 20, buy: true, red: 50, blue: 30, atCamp: false,
        mode: "support", supFight: true, supLock: "p2", supportJob: true,
        party: [{ key: "p1", name: "Apophis", leader: true }, { key: "p2", name: "Mika", leader: false }],
        sell: {
          on: true, at: 0.65, atCamp: false, fix: true, fixAt: 0.2, keepLuck: false, matAuto: true, matPrice: 50,
          buy: true, red: 50, blue: 30, redSize: "auto", blueSize: "auto",
          gearBy: { weapon: "common", hat: "common", top: "", pants: "", cape: "", shield: "", acc: "", glasses: "" },
        },
        rules: {
          sellAt: { min: 0.4, max: 0.9, step: 0.05 }, fixAt: [0.1, 0.2, 0.3, 0.5], potSize: ["auto", "s", "m", "l"],
          potMax: 300, potStepN: 10, priceSteps: [0, 5, 10, 20, 50, 100, 200, 500, 1000],
          groups: [["weapon", "อาวุธ"], ["hat", "หมวก"], ["top", "เสื้อ"], ["pants", "กางเกง / รองเท้า"], ["cape", "ผ้าคลุม"], ["shield", "โล่"], ["acc", "เครื่องประดับ"], ["glasses", "แว่น"]],
          sellGear: ["", "common", "rare", "epic"],
        },
        farm: { boss: false, loot: true, rest: false, flee: true, retaliate: true, share: true, group: true, skills: true, skillOnly: false, rise: true, range: "map", radius: 1300, lootWhen: "fight", hpPot: 0.5, spPot: 0.2 },
        stop: { on: false, mode: "after", hours: 2, at: 360, end: "camp" },
        hop: { on: false, n: 2 },
        low: { on: false, at: 0.2 },
        fall: { again: 0 },
        tix: { exp: false, job: false, drop: false },
        sup: { dist: "mid", heal: 0.7, warp: true, pay: false },
      },
      weight: { w: 3120, cap: 4200, pct: 74, band: 1, note: "HP/SP ไม่ฟื้นเอง" },
      dur: [{ slot: "weapon", v: 12 }, { slot: "top", v: 64 }],
      skills: icons.map(([c, k], i) => ({ k: k.toLowerCase(), name: "สกิล " + k, icon: svg(c, k), cd: i === 2 ? 4 : 0, cdText: i === 2 ? "4.2" : "", lv: "Lv" + (i + 1), empty: false, ult: i === 3 })),
      bottles: [
        { n: 1, name: "ยาแดง", icon: svg("#b91c1c", "1"), count: 12 },
        { n: 2, name: "ยาฟ้า", icon: svg("#1d4ed8", "2"), count: 7 },
        { n: 3, name: "ช่องลัด", icon: svg("#374151", "9"), count: 0 },
        { n: 4, name: "ช่องลัด", icon: svg("#374151", "0"), count: 0 },
      ],
      buffs: [
        { k: "meal", kind: "food", icon: svg("#a16207", "F"), t: "12m", title: "อาหาร" },
        { k: "bless", kind: "skill", icon: svg("#7c3aed", "B"), t: "8m", title: "พร" },
        { k: "pot", kind: "pot", icon: svg("#047857", "P"), t: "3m", title: "ยาบัฟ" },
      ],
    },
  };
  const second = list[1];
  if (second) {
    second.open = false;
    second.asleep = true;
    second.status = { kind: "asleep", account: "alt@nightcamp.app", hero: { name: "Apophis II", lv: 42 } };
  }
}

function broadcast() {
  if (managerWin && !managerWin.isDestroyed()) managerWin.webContents.send("nc:update", snapshot());
}

module.exports = { snapshot, broadcast, setManagerWin, getManagerWin };
