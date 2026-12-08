"use strict";

const $ = (sel, root = document) => root.querySelector(sel);

let S = null;
const KIND = {
  closed: { t: "ปิดอยู่", c: "" },
  asleep: { t: "หลับ", c: "" },
  loading: { t: "กำลังโหลด", c: "warn" },
  login: { t: "ยังไม่ล็อกอิน", c: "warn" },
  lobby: { t: "ล็อบบี้", c: "good" },
  game: { t: "ในเกม", c: "good" },
  intro: { t: "หน้าแรก", c: "warn" },
  error: { t: "มีปัญหา", c: "bad" },
};
const SLOT_NAME = {
  weapon: "อาวุธ", shield: "โล่", hat: "หมวก", head: "หมวก", top: "เสื้อ", pants: "กางเกง",
  shoes: "รองเท้า", robe: "ชุดยาว", gloves: "ถุงมือ", cape: "ผ้าคลุม",
};

function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function fmt(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v).toLocaleString("en-US") : "—";
}

function fmtMB(mb) {
  const v = Number(mb) || 0;
  return v >= 1024 ? (v / 1024).toFixed(1) + " GB" : Math.round(v) + " MB";
}

function segHTML(mode) {
  const items = [["auto", "อัตโนมัติ"], ["high", "สูง"], ["mid", "กลาง"], ["low", "ต่ำ"]];
  return items.map(([v, t]) => `<button class="segbtn${mode === v ? " on" : ""}" data-act="gfx" data-mode="${v}">${t}</button>`).join("");
}

function autoSummary(a) {
  if (!a) return "—";
  if (!a.on) return a.fix ? `ซ่อม ≤${a.fixAt}% (ต้องเปิดรอบขาย)` : "รอบขาย/ซ่อม ปิด";
  return `ซ่อม ${a.fix ? "≤" + a.fixAt + "%" : "ปิด"} · ขายของ${a.buy ? " · ซื้อ ยา " + a.red + "/" + a.blue : ""}`;
}

function autoModeHTML(a) {
  const m = a.mode === "support" ? (a.supFight ? "sf" : "sup") : "farm";
  const it = (v, t, dis) => `<button class="segbtn${m === v ? " on" : ""}" data-act="automode" data-mode="${v}" ${dis ? "disabled" : ""}>${t}</button>`;
  return `<div class="seg">${it("farm", "ฟาร์ม")}${it("sup", "ซัพ", !a.supportJob)}${it("sf", "ซัพ+ตี", !a.supportJob)}</div>`;
}

const RAR = { common: "ธรรมดา", rare: "หายาก", epic: "มหากาพย์", legend: "ตำนาน" };
let sellSlot = 0;

function sellFormHTML(a) {
  const s = a && a.sell, r = a && a.rules;
  if (!s || !r) return `<p class="hint">อ่านค่าตั้งของช่องนี้ไม่ครบ (ต้องอยู่ในเกมและโหลด AUTO แล้ว)</p>`;
  const opt = (v, t, cur) => `<option value="${esc(v)}"${String(cur) === String(v) ? " selected" : ""}>${esc(t)}</option>`;
  const atPct = Math.round((s.at || 0.65) * 100);
  const fixPct = Math.round((s.fixAt || 0.2) * 100);
  const atOpts = [];
  for (let p = 40; p <= 90; p += 5) atOpts.push(opt(p, p + "%", atPct));
  const fixOpts = (r.fixAt || [0.1, 0.2, 0.3, 0.5]).map((v) => opt(Math.round(v * 100), Math.round(v * 100) + "%", fixPct)).join("");
  const sizeOpts = (cur) => (r.potSize || ["auto", "s", "m", "l"])
    .map((v) => opt(v, v === "auto" ? "อัตโนมัติ" : v === "s" ? "เล็ก" : v === "m" ? "กลาง" : "ใหญ่", cur)).join("");
  const priceOpts = (r.priceSteps || [0, 5, 10, 20, 50, 100, 200, 500, 1000])
    .map((v) => opt(v, v === 0 ? "ไม่ขาย" : "≤ " + v, s.matPrice)).join("");
  const gear = (r.groups || []).map(([k, label]) =>
    `<label class="field"><span>${esc(label)} (ขายถึง)</span><select class="sel sf-gear" data-g="${esc(k)}">` +
    opt("", "ไม่ขาย", (s.gearBy || {})[k]) +
    (r.sellGear || []).filter(Boolean).map((v) => opt(v, RAR[v] || v, (s.gearBy || {})[k])).join("") +
    `</select></label>`).join("");
  return `
    <label class="chk"><input type="checkbox" id="sf-on" ${s.on ? "checked" : ""}> รอบขายอัตโนมัติ (เดินไปขายแล้วกลับมาฟาร์ม)</label>
    <label class="field"><span>เริ่มขายเมื่อน้ำหนักถึง</span><select class="sel" id="sf-at">${atOpts.join("")}</select></label>
    <label class="chk"><input type="checkbox" id="sf-atcamp" ${s.atCamp ? "checked" : ""}> ขายทุกครั้งที่กลับแคมป์</label>
    <label class="chk"><input type="checkbox" id="sf-fix" ${s.fix ? "checked" : ""}> ซ่อมของที่ป๋าหมูหริ่งเมื่อความทนเหลือ</label>
    <label class="field"><span>เกณฑ์ซ่อม</span><select class="sel" id="sf-fixat">${fixOpts}</select></label>
    <label class="chk"><input type="checkbox" id="sf-keep" ${s.keepLuck ? "checked" : ""}> เก็บของ luck ท็อป ไม่ขาย</label>
    <label class="chk"><input type="checkbox" id="sf-matauto" ${s.matAuto ? "checked" : ""}> ขายมัตถุดิบราคาถูกอัตโนมัติ</label>
    <label class="field"><span>ขายมัตถุดิบที่ราคา</span><select class="sel" id="sf-matprice">${priceOpts}</select></label>
    <label class="chk"><input type="checkbox" id="sf-buy" ${s.buy ? "checked" : ""}> ซื้อยาเติมระหว่างรอบขาย</label>
    <div class="grid2">
      <label class="field"><span>ยาแดง (เม็ด)</span><input type="number" id="sf-red" min="0" max="300" step="10" value="${s.red | 0}"></label>
      <label class="field"><span>ขนาด</span><select class="sel" id="sf-redsize">${sizeOpts(s.redSize)}</select></label>
      <label class="field"><span>ยาฟ้า (เม็ด)</span><input type="number" id="sf-blue" min="0" max="300" step="10" value="${s.blue | 0}"></label>
      <label class="field"><span>ขนาด</span><select class="sel" id="sf-bluesize">${sizeOpts(s.blueSize)}</select></label>
    </div>
    <div class="hint">เกราะ: ขายชิ้นที่ไม่สวมและเกรดไม่เกินที่เลือก (legend ไม่ถูกขายอัตโนมัติ)</div>
    ${gear}`;
}

function openSell(n) {
  const slot = S && S.slots.find((x) => x.n === n);
  const hero = slot && slot.status && slot.status.hero;
  const a = hero && hero.autoSet;
  if (!a) return;
  sellSlot = n;
  $("#sell-slot").textContent = `ช่อง ${n}`;
  $("#sell-body").innerHTML = sellFormHTML(a);
  $("#sell-modal").hidden = false;
}

function closeSell() {
  sellSlot = 0;
  $("#sell-modal").hidden = true;
}

function followHTML(a) {
  const list = a.party || [];
  const cur = a.supLock || "";
  const opts = [`<option value=""${cur ? "" : " selected"}>อัตโนมัติ (หัวหน้า/ใกล้สุด)</option>`];
  for (const p of list) opts.push(`<option value="${esc(p.key)}"${p.key === cur ? " selected" : ""}>${esc(p.name)}${p.leader ? " (หัวหน้า)" : ""}</option>`);
  if (cur && !list.some((p) => p.key === cur)) opts.push(`<option value="${esc(cur)}" selected>(คนเดิม · ไม่อยู่ในปาร์ตี้)</option>`);
  return `<select class="sel" data-act="follow" title="โหมดซัพจะตามคนนี้">${opts.join("")}</select>`;
}

function kindOf(slot) {
  if (slot.asleep) return "asleep";
  if (!slot.open) return "closed";
  const k = slot.status && slot.status.kind;
  return KIND[k] ? k : "loading";
}

function headBadge(slot) {
  const kind = kindOf(slot);
  const st = slot.status || {};
  if (kind === "game") {
    if (st.psave) return { t: "พักจอ · จอมืด", c: "warn" };
    if (st.online === false) return { t: "ออฟไลน์", c: "bad" };
    if (st.badgeBad) return { t: "เชื่อมต่อไม่ดี", c: "warn" };
    return { t: "ออนไลน์", c: "good" };
  }
  if (kind === "lobby" && st.account) return { t: "ล็อบบี้", c: "good" };
  return KIND[kind];
}

function bar(kind, pct, text) {
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  return `<div class="bar ${kind}" data-bar="${kind}"><span>${kind.toUpperCase()}</span><div class="track"><div class="fill" style="width:${p}%"></div></div><span class="num" data-num="${kind}">${esc(text)}</span></div>`;
}

// the hero's other numbers: the server's weight, the most worn piece, AUTO, bottles, channel, death
function hudHTML(h) {
  return skillsHTML(h) + bottlesHTML(h) + buffsHTML(h);
}

function skillsHTML(h) {
  const list = h.skills || [];
  if (!list.length) return "";
  const cells = list.map((s) => {
    if (s.empty || !s.icon) return `<span class="ico empty" title="ว่าง"></span>`;
    const cd = Number(s.cd) > 0 && s.cdText ? `<i>${esc(s.cdText)}</i>` : "";
    return `<span class="ico${cd ? " cooling" : ""}" title="${esc(s.name)}${s.lv ? " · " + esc(s.lv) : ""}">` +
      `<img src="${esc(s.icon)}" alt="" loading="lazy"><b>${esc(String(s.k || "").toUpperCase())}</b>${cd}</span>`;
  }).join("");
  return `<div class="hud-row"><span class="hud-label">สกิล</span><div class="icons">${cells}</div></div>`;
}

function bottlesHTML(h) {
  const list = h.bottles || [];
  if (!list.length) return "";
  const cells = list.map((x) => `<span class="ico${x.count > 0 ? "" : " empty"}" title="${esc(x.name)} · ${x.count}">` +
    `<img src="${esc(x.icon)}" alt="" loading="lazy"><b>${x.count}</b></span>`).join("");
  return `<div class="hud-row"><span class="hud-label">ยา</span><div class="icons">${cells}</div></div>`;
}

function buffsHTML(h) {
  const list = h.buffs || [];
  if (!list.length) return `<div class="hud-row"><span class="hud-label">บัฟ</span><span class="none">ไม่มี</span></div>`;
  const cells = list.map((b) => `<span class="ico buff${b.bad ? " bad" : ""}" title="${esc(b.title || b.k)}">` +
    (b.icon ? `<img src="${esc(b.icon)}" alt="" loading="lazy">` : "") + `<b>${esc(b.t)}</b></span>`).join("");
  return `<div class="hud-row"><span class="hud-label">บัฟ</span><div class="icons">${cells}</div></div>`;
}

function chipsHTML(h, memMB) {
  const out = [];
  if (memMB > 0) out.push(`<span class="chip" title="หน่วยความจำของหน้าจอนี้ (working set)">RAM ${fmtMB(memMB)}</span>`);
  const w = h.weight;
  if (w && w.cap > 0) {
    const tone = w.band >= 4 ? "bad" : w.band >= 2 ? "warn" : "";
    out.push(`<span class="chip ${tone}" title="${esc(w.note || "")}">น้ำหนัก ${fmt(w.w)}/${fmt(w.cap)} · ${w.pct}%</span>`);
  }
  const d = (h.dur || [])[0];
  if (d && d.v <= 20) {
    const nm = SLOT_NAME[d.slot] || d.slot;
    out.push(`<span class="chip ${d.v <= 0 ? "bad" : "warn"}">${d.v <= 0 ? nm + "แตก" : nm + " " + d.v + "%"}</span>`);
  }
  out.push(`<span class="chip ${h.auto ? "good" : ""}">AUTO ${h.auto ? "เปิด" : "ปิด"}</span>`);
  const a = h.autoSet;
  if (a) {
    if (a.on) {
      out.push(`<span class="chip good">ขายของ</span>`);
      if (a.fix) out.push(`<span class="chip good">ซ่อม ≤${a.fixAt}%</span>`);
      if (a.buy) out.push(`<span class="chip">ซื้อ ยา ${a.red}/${a.blue}</span>`);
    } else if (a.fix) {
      out.push(`<span class="chip warn">ซ่อม ≤${a.fixAt}% · ต้องเปิดรอบขาย</span>`);
    }
  }
  if (h.ch) out.push(`<span class="chip">CH ${esc(h.ch)}${h.rtt != null ? " · " + h.rtt + "ms" : ""}</span>`);
  if (h.coins) out.push(`<span class="chip">เหรียญ ${esc(h.coins)}</span>`);
  if (h.dead) out.push(`<span class="chip bad">ตาย · รอฟื้น</span>`);
  else if (h.sit) out.push(`<span class="chip">นั่งพัก</span>`);
  return out.join("");
}

function sigOf(slot) {
  const st = slot.status || {};
  const a = st.hero && st.hero.autoSet;
  return [slot.open, slot.parked, slot.mobile, slot.asleep, slot.safety, st.kind, st.account, st.hero && st.hero.name, st.hero && st.hero.lv,
    st.hero && st.hero.auto, st.online, st.badgeBad, st.badge, st.map, st.error, st.psave, st.mobileOn, st.gfx,
    a ? [a.mode, a.supFight, a.supLock, (a.party || []).map((p) => p.key).join(","), a.on, a.fix, a.fixAt, a.buy, a.red, a.blue, a.at].join(":") : ""].join("|");
}

function bodyHTML(slot) {
  const st = slot.status || {};
  const kind = kindOf(slot);
  const hero = st.hero;
  if (kind === "asleep") {
    return `<div class="empty"><p>หลับอยู่ · คืนแรมแล้ว</p>
      <button class="btn primary" data-act="wake">ปลุกช่อง ${slot.n}</button>
      <p>${hero ? esc(hero.name) + " · Lv " + esc(hero.lv) : "ปลุกแล้วเกมจะต่อบัญชีเดิมให้เอง"}</p></div>`;
  }
  if (kind === "closed") {
    return `<div class="empty"><p>ยังไม่เปิดจอ</p><button class="btn primary" data-act="open">เปิดช่อง ${slot.n}</button></div>`;
  }
  if (kind === "login") {
    return `<div class="empty"><p>ยังไม่ล็อกอิน</p><button class="btn primary" data-act="focus">ไปที่จอเพื่อล็อกอิน</button><p>${esc(st.account || "")}</p></div>`;
  }
  if (kind === "intro") {
    return `<div class="empty"><p>หน้าแรก / กำลังโหลดเกม…</p></div>`;
  }
  if (kind === "lobby") {
    return `<div class="who"><b>${esc(st.account || "ล็อบบี้")}</b></div>
      <div class="kv"><span>สถานะ</span><b>เลือกตัวละคร / เข้าเล่น</b></div>
      <div class="rowline"><span class="hud-label">บัญชี</span><span class="spacer"></span><button class="btn tiny ghost" data-act="logout">ลืมบัญชี</button></div>`;
  }
  if (kind === "error") {
    return `<div class="empty"><p>หน้าจอมีปัญหา</p><button class="btn" data-act="reload">รีโหลดจอ</button></div>`;
  }
  if (hero) {
    return `<div class="who"><b>${esc(hero.name)}</b><span>Lv ${esc(hero.lv)} · ${esc(hero.job)}</span></div>
      <div class="kv"><span>บัญชี</span><b>${esc(st.account || "—")}</b></div>
      <div class="kv"><span>แผนที่</span><b>${esc(st.map || "—")}</b></div>
      <div class="rowline"><span class="hud-label">ภาพ</span><div class="seg">${segHTML(st.gfx)}</div><span class="spacer"></span><button class="btn tiny ghost" data-act="logout" title="ออกจากระบบของช่องนี้ เพื่อสลับบัญชี">ลืมบัญชี</button></div>
      <div class="rowline"><span class="hud-label">AUTO</span><span class="note">${esc(autoSummary(hero.autoSet))}</span><span class="spacer"></span><button class="btn tiny ${hero.auto ? "on" : ""}" data-act="auto" title="เปิด/ปิดออโต้ฟาร์ม (เหมือนกด Z)">AUTO: ${hero.auto ? "เปิด" : "ปิด"}</button><button class="btn tiny ${slot.safety ? "on" : ""}" data-act="safety" title="HP ≤40% หรือ SP ≤20% ให้ดื่มยาให้เอง (ตัวซัพเดินตามแล้วไม่ดื่มยา)">ยา: ${slot.safety ? "เปิด" : "ปิด"}</button><button class="btn tiny ghost" data-act="sell" title="ตั้งค่าขายของ/ซื้อยา/ซ่อม จากหน้านี้">ขาย/ซื้อ</button><button class="btn tiny ghost" data-act="autoset" title="เปิดหน้าตั้งค่า AUTO ของเกม: ซ่อมที่เมือง ขายของ เติมยา">ตั้งค่า</button></div>
      ${hero.autoSet ? `<div class="rowline"><span class="hud-label">โหมด</span>${autoModeHTML(hero.autoSet)}<span class="spacer"></span>${hero.autoSet.mode === "support" ? followHTML(hero.autoSet) : ""}</div>` : ""}
      <div class="bars">
        ${bar("hp", hero.hpPct, `${fmt(hero.hp)} / ${fmt(hero.maxHp)}`)}
        ${bar("sp", hero.spPct, `${fmt(hero.sp)} / ${fmt(hero.maxSp)}`)}
        ${bar("xp", hero.xpPct, hero.xpText || "0%")}
      </div>
      <div class="chips">${chipsHTML(hero, slot.memMB)}</div>
      <div class="hud" data-f="hud">${hudHTML(hero)}</div>
      <div class="line-badge">${st.badgeBad ? esc(st.badge || "การเชื่อมต่อไม่ปกติ") : ""}</div>`;
  }
  if (kind === "game") {
    return `<div class="kv"><span>บัญชี</span><b>${esc(st.account || "—")}</b></div>
      <div class="line-badge">${st.badgeBad ? esc(st.badge || "การเชื่อมต่อไม่ปกติ") : "อยู่ในเกม · รอค่า HUD"}</div>`;
  }
  return `<div class="empty"><p>กำลังโหลดหน้าจอ…</p></div>`;
}

function cardHTML(slot) {
  const kind = kindOf(slot);
  const st = slot.status || {};
  const hb = headBadge(slot);
  const dot = kind === "game" ? (st.online === false ? "bad" : "good") : hb.c;
  const asleep = !!slot.asleep;
  const parked = slot.parked ? `<span class="badge warn">ซ่อนจอ · ยังทำงาน</span>` : "";
  const psave = !!st.psave;
  const canPsave = kind === "game" && !!slot.mobile && !!st.mobileOn;
  const psaveTitle = canPsave || psave ? "โหมดประหยัดพลังงานของเกม (จอมืด · AUTO ยังทำงาน)" : "ต้องเปิด 'มือถือ' ก่อน เกมจึงให้ใช้โหมดนี้";
  let footer;
  if (asleep) {
    footer = `<button class="btn primary grow" data-act="wake">ปลุก</button>
      <button class="btn danger" data-act="close">ลืมช่องนี้</button>`;
  } else if (!slot.open) {
    footer = `<button class="btn primary grow" data-act="open">เปิดช่อง ${slot.n}</button>`;
  } else {
    footer = `<button class="btn grow" data-act="focus">โฟกัส</button>
      <button class="btn ${psave ? "primary" : ""}" data-act="psave" title="${esc(psaveTitle)}" ${(canPsave || psave) ? "" : "disabled"}>${psave ? "ปลุก" : "พักจอ"}</button>
      <button class="btn" data-act="sleep" title="หลับ: ปิดหน้าจอทิ้ง คืนแรม ตัวละครออกจากเกม · ปลุกแล้วเกมต่อบัญชีเดิมให้">หลับ</button>
      <button class="btn" data-act="reload">รีโหลด</button>
      <button class="btn danger" data-act="close">ปิด</button>`;
  }
  return `<article class="card" data-n="${slot.n}">
    <header>
      <span class="dot ${dot}"></span>
      <span class="slot-name">ช่อง ${slot.n}</span>
      <span class="badge ${hb.c}" data-f="head">${esc(hb.t)}</span>
      ${asleep ? `<span class="badge">ไม่กินแรม</span>` : ""}
      ${parked}
      <span class="spacer"></span>
      <button class="btn ghost ${slot.mobile ? "on" : ""}" data-act="mobile" ${asleep ? "disabled" : ""} title="สลับ HUD มือถือของเกม (ตั้งค่าเดียวกับ ESC > ตั้งค่า > ปุ่มแบบมือถือ)">มือถือ: ${slot.mobile ? "เปิด" : "ปิด"}</button>
    </header>
    <div class="body">${bodyHTML(slot)}</div>
    <footer>${footer}</footer>
  </article>`;
}

function updateFields(card, slot) {
  const st = slot.status || {};
  const hero = st.hero;
  if (!hero) return;
  const set = (k, pct, text) => {
    const f = card.querySelector(`[data-bar="${k}"] .fill`);
    const num = card.querySelector(`[data-num="${k}"]`);
    if (f) f.style.width = `${Math.max(0, Math.min(100, Number(pct) || 0))}%`;
    if (num) num.textContent = text;
  };
  set("hp", hero.hpPct, `${fmt(hero.hp)} / ${fmt(hero.maxHp)}`);
  set("sp", hero.spPct, `${fmt(hero.sp)} / ${fmt(hero.maxSp)}`);
  set("xp", hero.xpPct, hero.xpText || "0%");
  const chips = card.querySelector(".chips");
  if (chips) chips.innerHTML = chipsHTML(hero, slot.memMB);
  const hudEl = card.querySelector('[data-f="hud"]');
  if (hudEl) hudEl.innerHTML = hudHTML(hero);
}

function render() {
  if (!S) return;
  const wrap = $("#slots");
  for (const slot of S.slots) {
    let card = wrap.querySelector(`.card[data-n="${slot.n}"]`);
    const sig = sigOf(slot);
    if (!card) {
      wrap.insertAdjacentHTML("beforeend", cardHTML(slot));
      card = wrap.querySelector(`.card[data-n="${slot.n}"]`);
      card.dataset.sig = sig;
    } else if (card.dataset.sig !== sig) {
      card.outerHTML = cardHTML(slot);
      card = wrap.querySelector(`.card[data-n="${slot.n}"]`);
      card.dataset.sig = sig;
    } else {
      updateFields(card, slot);
    }
  }
  const open = S.slots.filter((s) => s.open).length;
  $("#open-all").disabled = S.slots.every((s) => s.open);
  $("#sleep-all").disabled = open === 0;
  const lg = $("#logging");
  if (lg) {
    lg.textContent = `log: ${S.app.logging ? "เปิด" : "ปิด"}`;
    lg.classList.toggle("on", !!S.app.logging);
  }
  $("#meta").textContent = `v${S.app.version} · ${S.app.maxSlots} จอ · RAM ${fmtMB(S.app.memMB)} · ${S.app.gameUrl}`;
}

async function apply(promise) {
  const next = await promise;
  if (next) { S = next; render(); }
}

document.addEventListener("change", (e) => {
  const sel = e.target.closest('[data-act="follow"]');
  if (!sel) return;
  const card = sel.closest(".card");
  const n = card ? Number(card.dataset.n) : 0;
  if (n) apply(window.nc.autocfg(n, { supLock: sel.value }));
});

document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const act = btn.dataset.act;
  const card = btn.closest(".card");
  const n = card ? Number(card.dataset.n) : 0;
  if (!n) return;
  const nc = window.nc;
  if (act === "open") apply(nc.open(n));
  else if (act === "focus") apply(nc.focus(n));
  else if (act === "sleep") apply(nc.sleep(n));
  else if (act === "wake") apply(nc.wake(n));
  else if (act === "psave") apply(nc.psave(n, card.querySelector('[data-act="psave"]').textContent.includes("พักจอ")));
  else if (act === "gfx") apply(nc.gfx(n, btn.dataset.mode));
  else if (act === "autoset") apply(nc.autoset(n));
  else if (act === "sell") openSell(n);
  else if (act === "auto") apply(nc.auto(n, !btn.textContent.includes("เปิด")));
  else if (act === "safety") apply(nc.safety(n, !btn.textContent.includes("เปิด")));
  else if (act === "automode") {
    const m = btn.dataset.mode;
    apply(nc.autocfg(n, m === "farm" ? { mode: "farm" } : { mode: "support", supFight: m === "sf" }));
  }
  else if (act === "logout") { if (confirm("ลืมบัญชีของช่องนี้? ต้องล็อกอินใหม่เพื่อเปลี่ยนบัญชี")) apply(nc.logout(n)); }
  else if (act === "reload") apply(nc.reload(n));
  else if (act === "close") apply(nc.close(n));
  else if (act === "mobile") apply(nc.mobile(n, !(card.querySelector('[data-act="mobile"]').textContent.includes("เปิด"))));
});

$("#open-all").addEventListener("click", async () => {
  if (!S) return;
  for (const s of S.slots) if (!s.open) await (s.asleep ? window.nc.wake(s.n) : window.nc.open(s.n));
});

$("#sleep-all").addEventListener("click", async () => {
  if (!S) return;
  for (const s of S.slots) if (s.open) await window.nc.sleep(s.n);
});

$("#logs").addEventListener("click", () => window.nc.openLogs());

$("#logging").addEventListener("click", () => {
  if (S) window.nc.logging(!S.app.logging);
});

$("#sell-close").addEventListener("click", closeSell);
$("#sell-cancel").addEventListener("click", closeSell);
$("#sell-save").addEventListener("click", () => {
  if (!sellSlot) return;
  const g = (id) => $("#" + id);
  if (!g("sf-on")) { closeSell(); return; }
  const patch = {
    on: g("sf-on").checked,
    at: Number(g("sf-at").value),
    atCamp: g("sf-atcamp").checked,
    fix: g("sf-fix").checked,
    fixAt: Number(g("sf-fixat").value),
    keepLuck: g("sf-keep").checked,
    matAuto: g("sf-matauto").checked,
    matPrice: Number(g("sf-matprice").value),
    buy: g("sf-buy").checked,
    red: Number(g("sf-red").value),
    redSize: g("sf-redsize").value,
    blue: Number(g("sf-blue").value),
    blueSize: g("sf-bluesize").value,
    gearBy: {},
  };
  for (const sel of document.querySelectorAll("#sell-body .sf-gear")) patch.gearBy[sel.dataset.g] = sel.value;
  apply(window.nc.sellcfg(sellSlot, patch));
  closeSell();
});
$("#sell-modal").addEventListener("click", (e) => {
  if (e.target.id === "sell-modal") closeSell();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("#sell-modal").hidden) closeSell();
});

(async () => {
  S = await window.nc.getState();
  render();
  window.nc.onUpdate((next) => { S = next; render(); });
})();
