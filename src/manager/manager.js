"use strict";

const $ = (sel, root = document) => root.querySelector(sel);

let toastTimer = 0;
function toast(message) {
  const el = $("#toast");
  if (!el) return;
  el.textContent = String(message || "");
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2800);
}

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

// main may send app.notify as a boolean or as a small object; both read the same
function notifyOn(app) {
  const v = app && app.notify;
  if (v && typeof v === "object") return !!v.on;
  return !!v;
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

// what the support settings really are, read from the game (NC.Auto.set) — the card shows
// this line so "ซัพปลอดภัย" has something visible to prove it took
function autoModeName(a) {
  if (!a) return "";
  if (a.mode === "support") {
    if (a.supFight) return a.farm && a.farm.boss ? "ซัพช่วยบอส" : "ซัพ+ตี";
    return "ซัพ";
  }
  return a.farm && a.farm.boss ? "ฟาร์ม+บอส" : "ฟาร์ม";
}

function supSummary(a) {  const s = a && a.sup;
  if (!s) return "—";
  const dist = { close: "ชิด", mid: "ใกล้ 250", far: "เว้น 380" }[s.dist] || s.dist;
  const heal = Math.round((Number(s.heal) || 0.7) * 100);
  const warp = s.warp ? (s.pay ? "วาร์ปตาม (จ่ายค่า)" : "วาร์ปตาม") : "ไม่ข้ามแมพ";
  return `เดินตาม ${dist} · ฮีลที่ ${heal}% · ${warp}`;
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
    ${a.hasPack === false ? `<div class="hint warn">ยังไม่มี AUTO Premium — ค่าที่ตั้งจะถูกเก็บไว้ แต่รอบขาย/ซื้อจะยังไม่ทำงาน</div>` : ""}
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

function syncModal() {
  const any = !$("#sell-modal").hidden || !$("#auto-modal").hidden || !$("#creds-modal").hidden || !$("#stats-modal").hidden;
  for (const el of [document.querySelector(".top"), $("#slots")]) if (el) el.inert = any;
}

function openSell(n) {
  const slot = S && S.slots.find((x) => x.n === n);
  const hero = slot && slot.status && slot.status.hero;
  const a = (hero && hero.autoSet) || {};
  closeAuto();
  sellSlot = n;
  $("#sell-slot").textContent = `ช่อง ${n}`;
  $("#sell-note").textContent = "ชุดเดียวกับหน้าตั้งค่า AUTO ของเกม";
  $("#sell-body").innerHTML = sellFormHTML(a);
  $("#sell-modal").hidden = false;
  syncModal();
}

function closeSell() {
  sellSlot = 0;
  $("#sell-modal").hidden = true;
  syncModal();
}

function followHTML(a) {
  const list = a.party || [];
  const cur = a.supLock || "";
  const opts = [`<option value=""${cur ? "" : " selected"}>อัตโนมัติ (หัวหน้า/ใกล้สุด)</option>`];
  for (const p of list) opts.push(`<option value="${esc(p.key)}"${p.key === cur ? " selected" : ""}>${esc(p.name)}${p.leader ? " (หัวหน้า)" : ""}</option>`);
  if (cur && !list.some((p) => p.key === cur)) opts.push(`<option value="${esc(cur)}" selected>(คนเดิม · ไม่อยู่ในปาร์ตี้)</option>`);
  return `<select class="sel" data-act="follow" title="โหมดซัพจะตามคนนี้ · แต่ละช่องตั้งแยกกันได้">${opts.join("")}</select>`;
}

function autoFormHTML(a, skills) {
  const noPack = a && a.hasPack === false
    ? `<div class="hint warn">ยังไม่มี AUTO Premium — ค่าที่ตั้งจะถูกเก็บไว้ แต่ส่วนที่ติด Premium จะยังไม่ทำงาน</div>`
    : "";
  if (window.NCAutoPanel && window.NCAutoSpec) {
    const values = Object.assign({}, a || {}, { skills: Array.isArray(skills) ? skills : [] });
    try { return noPack + window.NCAutoPanel.render(window.NCAutoSpec, values); } catch (e) { /* fall through to the built-in form */ }
  }
  const f = a && a.farm;
  if (!f) return `<p class="hint">อ่านค่าตั้ง AUTO ไม่ครบ (ต้องอยู่ในเกม)</p>`;
  const st = a.stop || { on: false, mode: "after", hours: 2, at: 360, end: "camp" };
  const hp = a.hop || { on: false, n: 2 };
  const lo = a.low || { on: false, at: 0.2 };
  const fa = a.fall || { again: 0 };
  const tx = a.tix || { exp: false, job: false, drop: false };
  const su = a.sup || { dist: "mid", heal: 0.7, warp: true, pay: false };
  const opt = (v, t, cur) => `<option value="${esc(v)}"${String(cur) === String(v) ? " selected" : ""}>${esc(t)}</option>`;
  const chk = (id, on, label) => `<label class="chk"><input type="checkbox" id="${id}" ${on ? "checked" : ""}> ${label}</label>`;
  const pct = (v) => Math.round((Number(v) || 0) * 100);
  const pctRange = (cur) => {
    const out = [];
    for (let p = 0; p <= 100; p += 5) out.push(opt(p, p ? p + "%" : "ไม่ใช้", pct(cur)));
    return out.join("");
  };
  const hpOpts = pctRange(f.hpPot);
  const spOpts = pctRange(f.spPot);
  const hours = [0.5, 1, 1.5, 2, 3, 4, 6, 8, 12].map((v) => opt(v, v + " ชม.", st.hours)).join("");
  const mins = String(Math.floor((st.at || 0) / 60)).padStart(2, "0") + ":" + String((st.at || 0) % 60).padStart(2, "0");
  const lowAt = [0.1, 0.15, 0.2, 0.25, 0.3, 0.4].map((v) => opt(pct(v), pct(v) + "%", pct(lo.at))).join("");
  const again = [0, 15, 30, 60].map((v) => opt(v, v ? v + " นาที" : "ไม่กลับ", fa.again)).join("");
  return `
    <div class="sec">ฟาร์ม</div>
    ${chk("af-boss", f.boss, "ตีบอส")}
    ${chk("af-loot", f.loot, "เก็บของดรอป")}
    ${chk("af-rest", f.rest, "นั่งพักเมื่อ HP/SP ต่ำ")}
    ${chk("af-flee", f.flee, "ถอยเมื่อเลือดน้อย")}
    ${chk("af-retaliate", f.retaliate, "ตีกลับมอนที่ตีเรา")}
    ${chk("af-share", f.share, "ไม่แย่งตีมอนที่คนอื่นสู้อยู่")}
    ${chk("af-group", f.group, "ฟาร์มข้างปาร์ตี้")}
    ${chk("af-skills", f.skills, "ใช้สกิล")}
    ${chk("af-skillonly", f.skillOnly, "ใช้แต่สกิล ไม่ตีธรรมดา")}
    <label class="field"><span>ระยะฟาร์ม</span><select class="sel" id="af-range">${opt("map", "ทั้งแมพ", f.range)}${opt("near", "รอบตัว", f.range)}</select></label>
    <label class="field"><span>รัศมี (px)</span><input type="number" id="af-radius" min="200" max="2000" step="100" value="${f.radius | 0}"></label>
    <label class="field"><span>เก็บของเมื่อ</span><select class="sel" id="af-lootwhen">${opt("fight", "จบรอบตี", f.lootWhen)}${opt("near", "เห็นปุ๊บเก็บ", f.lootWhen)}</select></label>
    <div class="sec">ยา</div>
    <label class="field"><span>ดื่มยาแดงเมื่อ HP ≤</span><select class="sel" id="af-hp">${hpOpts}</select></label>
    <label class="field"><span>ดื่มยาฟ้าเมื่อ SP ≤</span><select class="sel" id="af-sp">${spOpts}</select></label>
    <div class="sec">ตาย / ตั๋ว</div>
    ${chk("af-rise", f.rise, "ลุกเองเมื่อฟื้น")}
    <label class="field"><span>ล้มแล้วกลับมาฟาร์มเองใน</span><select class="sel" id="af-fall">${again}</select></label>
    ${chk("af-tix-exp", tx.exp, "ต่อตั๋ว EXP อัตโนมัติ")}
    ${chk("af-tix-job", tx.job, "ต่อตั๋ว Job อัตโนมัติ")}
    ${chk("af-tix-drop", tx.drop, "ต่อตั๋ว Drop อัตโนมัติ")}
    <div class="sec">หยุด / ย้ายช่อง</div>
    ${a.hasPack === false ? `<div class="hint warn">ส่วนนี้ต้องมี AUTO Premium</div>` : ""}
    ${chk("af-stop-on", st.on, "หยุด AUTO ตามเวลา")}
    <label class="field"><span>แบบ</span><select class="sel" id="af-stop-mode">${opt("after", "หลังฟาร์ม (ชม.)", st.mode)}${opt("at", "ถึงเวลานาฬิกา", st.mode)}</select></label>
    <label class="field"><span>ชั่วโมง</span><select class="sel" id="af-stop-hours">${hours}</select></label>
    <label class="field"><span>เวลานาฬิกา</span><input type="time" id="af-stop-at" value="${mins}"></label>
    <label class="field"><span>หยุดแล้ว</span><select class="sel" id="af-stop-end">${opt("camp", "กลับแคมป์", st.end)}${opt("here", "อยู่ที่เดิม", st.end)}</select></label>
    ${chk("af-hop-on", hp.on, "ย้ายช่องเมื่อคนเยอะ")}
    <label class="field"><span>คนต่อช่อง</span><select class="sel" id="af-hop-n">${[1, 2, 3, 4].map((v) => opt(v, v + " คน", hp.n)).join("")}</select></label>
    ${chk("af-low-on", lo.on, "วาร์ปกลับแคมป์เมื่อ HP ต่ำ")}
    <label class="field"><span>เกณฑ์วาร์ป</span><select class="sel" id="af-low-at">${lowAt}</select></label>
    <div class="sec">ซัพพอร์ต</div>
    <label class="field"><span>ระยะตาม</span><select class="sel" id="af-supdist">${opt("close", "ชิด (150)", su.dist)}${opt("mid", "ใกล้ (250)", su.dist)}${opt("far", "เว้น (380)", su.dist)}</select></label>
    <label class="field"><span>ฮีลเมื่อเพื่อน HP ≤</span><select class="sel" id="af-supheal">${[0.5, 0.7, 0.9].map((v) => opt(pct(v), pct(v) + "%", pct(su.heal))).join("")}</select></label>
    ${chk("af-supwarp", su.warp, "เดินตามเพื่อนที่วาร์ปไปแมพอื่น")}
    ${chk("af-suppay", su.pay, "จ่ายวาร์ปตามเพื่อน (ต้องมีแพ็ก)")}
  `;
}

let autoSlot = 0;
function openAuto(n) {
  const slot = S && S.slots.find((x) => x.n === n);
  const hero = slot && slot.status && slot.status.hero;
  const a = (hero && hero.autoSet) || {};
  closeSell();
  autoSlot = n;
  $("#auto-slot").textContent = `ช่อง ${n}`;
  $("#auto-note").textContent = "ชุดเดียวกับหน้าตั้งค่า AUTO ของเกม";
  $("#auto-body").innerHTML = autoFormHTML(a, hero && hero.skills);
  if (window.NCAutoPanel && window.NCAutoPanel.bind) window.NCAutoPanel.bind($("#auto-body"));
  $("#auto-modal").hidden = false;
  syncModal();
}
function closeAuto() {
  autoSlot = 0;
  $("#auto-modal").hidden = true;
  syncModal();
}

let credsSlot = 0;
async function openCreds(n) {
  closeSell();
  closeAuto();
  credsSlot = n;
  $("#creds-slot").textContent = `ช่อง ${n}`;
  $("#cred-user").value = "";
  $("#cred-pass").value = "";
  $("#cred-show").checked = false;
  $("#cred-pass").type = "password";
  $("#creds-note").textContent = "";
  $("#creds-modal").hidden = false;
  syncModal();
  const c = await window.nc.credsGet(n);
  if (credsSlot !== n) return;
  $("#cred-user").value = (c && c.user) || "";
  $("#cred-pass").value = (c && c.pass) || "";
}

function closeCreds() {
  credsSlot = 0;
  $("#creds-modal").hidden = true;
  syncModal();
}

let statsDays = 7;
let statsKey = "";
let statsMode = "days"; // "days" | "hourly"
let statsSeq = 0;
const STATS_HOURS = 24;

function statCard(label, value, tone) {
  return `<div class="stat-card"><b class="${tone || ""}">${esc(String(value))}</b><span>${esc(label)}</span></div>`;
}

function chartSVG(days) {
  if (!days.length) return `<p class="hint">ยังไม่มีข้อมูล</p>`;
  const W = 620, H = 200, P = 26, B = 26;
  const maxCoins = Math.max(1, ...days.map((d) => d.coinsGain));
  const maxDeaths = Math.max(1, ...days.map((d) => d.deaths));
  const n = days.length;
  const step = (W - P * 2) / n;
  const bars = days.map((d, i) => {
    const h = (d.coinsGain / maxCoins) * (H - P - B);
    const x = P + i * step + step * 0.15;
    const w = Math.max(1.5, step * 0.7);
    return `<rect x="${x.toFixed(1)}" y="${(H - B - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="url(#g)"></rect>`;
  }).join("");
  const dots = days.map((d, i) => d.deaths
    ? `<circle cx="${(P + i * step + step / 2).toFixed(1)}" cy="${(H - B - (d.deaths / maxDeaths) * (H - P - B) * 0.9).toFixed(1)}" r="3.5" fill="#f87171"></circle>`
    : "").join("");
  const grid = [0.25, 0.5, 0.75, 1].map((f) => `<line x1="${P}" x2="${W - P}" y1="${(H - B - (H - P - B) * f).toFixed(1)}" y2="${(H - B - (H - P - B) * f).toFixed(1)}" stroke="#2e2a4d" stroke-dasharray="3 4"></line>`).join("");
  const labels = days.map((d, i) => (n <= 7 || i === 0 || i === n - 1)
    ? `<text x="${(P + i * step + step / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#9b95b8" font-size="9">${esc(d.date.slice(5).replace("-", "/"))}</text>`
    : "").join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbbf24" stop-opacity=".95"/><stop offset="1" stop-color="#b45309" stop-opacity=".55"/></linearGradient></defs>
    <text x="${P}" y="14" fill="#9b95b8" font-size="10">เงินที่ฟาร์มได้ · สูงสุด ${esc(fmt(maxCoins))}</text>
    <text x="${W - P}" y="14" text-anchor="end" fill="#9b95b8" font-size="10">ตาย (จุดแดง)</text>
    ${grid}${bars}${dots}${labels}</svg>`;
}

function hourPad(h) {
  return String(Math.max(0, Math.min(23, Number(h) || 0))).padStart(2, "0") + ":00";
}

// nc:stats/hourly returns sparse rows; lay them on the last `hours` clock slots
// so a quiet hour is a gap in the chart, not a missing x label.
function hourSlots(rows, hours) {
  const list = (Array.isArray(rows) ? rows : (rows && rows.hours) || [])
    .filter((r) => r && r.date && Number.isFinite(Number(r.hour)))
    .map((r) => ({
      date: String(r.date),
      hour: Number(r.hour),
      coinsGain: Number(r.coinsGain) || 0,
      coinsSpend: Number(r.coinsSpend) || 0,
      xpGain: Number(r.xpGain) || 0,
      xpLost: Number(r.xpLost) || 0,
      deaths: Number(r.deaths) || 0,
      seconds: Number(r.seconds) || 0,
    }))
    .sort((a, b) => (a.date === b.date ? a.hour - b.hour : a.date < b.date ? -1 : 1));
  if (!list.length) return [];
  if (list.length > hours) return list.slice(list.length - hours);
  const byKey = new Map(list.map((r) => [`${r.date}#${r.hour}`, r]));
  const last = list[list.length - 1];
  const base = new Date(`${last.date}T00:00:00`);
  if (!Number.isFinite(base.getTime())) return list;
  base.setHours(last.hour, 0, 0, 0);
  const out = [];
  for (let i = hours - 1; i >= 0; i--) {
    const t = new Date(base.getTime() - i * 3600000);
    const date = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
    const hour = t.getHours();
    out.push(byKey.get(`${date}#${hour}`) || {
      date, hour, coinsGain: 0, coinsSpend: 0, xpGain: 0, xpLost: 0, deaths: 0, seconds: 0, empty: true,
    });
  }
  return out;
}

function hourlySVG(slots) {
  if (!slots.length) return `<p class="hint">ยังไม่มีข้อมูล</p>`;
  const W = 620, H = 176, P = 26, T = 20, B = 30;
  const maxCoins = Math.max(1, ...slots.map((d) => d.coinsGain));
  const n = slots.length;
  const step = (W - P * 2) / n;
  const plot = H - T - B;
  const bars = slots.map((d, i) => {
    const h = (d.coinsGain / maxCoins) * plot;
    const x = P + i * step + step * 0.18;
    const w = Math.max(1.5, step * 0.64);
    const tip = `${hourPad(d.hour)} · เงิน ${fmt(d.coinsGain)} · ตาย ${d.deaths} · ${Math.round(d.seconds / 60)} นาที`;
    return `<g><title>${esc(tip)}</title>` +
      `<rect x="${x.toFixed(1)}" y="${(H - B - h).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(0, h).toFixed(1)}" rx="2" fill="url(#hg)"></rect>` +
      (d.deaths ? `<circle cx="${(x + w / 2).toFixed(1)}" cy="${(H - B - 5).toFixed(1)}" r="2.6" fill="#f87171"></circle>` : "") +
      `</g>`;
  }).join("");
  const grid = [0.25, 0.5, 0.75, 1].map((f) => `<line x1="${P}" x2="${W - P}" y1="${(H - B - plot * f).toFixed(1)}" y2="${(H - B - plot * f).toFixed(1)}" stroke="#2e2a4d" stroke-dasharray="3 4"></line>`).join("");
  const labels = slots.map((d, i) => (i % 3 === 0 || i === n - 1)
    ? `<text x="${(P + i * step + step / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#9b95b8" font-size="9">${hourPad(d.hour)}</text>`
    : "").join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img">
    <defs><linearGradient id="hg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbbf24" stop-opacity=".95"/><stop offset="1" stop-color="#b45309" stop-opacity=".55"/></linearGradient></defs>
    <text x="${P}" y="14" fill="#9b95b8" font-size="10">เงินที่ฟาร์มได้ต่อชั่วโมง · สูงสุด ${esc(fmt(maxCoins))}</text>
    <text x="${W - P}" y="14" text-anchor="end" fill="#9b95b8" font-size="10">24 ชั่วโมงล่าสุด · ตาย (จุดแดง)</text>
    ${grid}${bars}${labels}</svg>`;
}

async function renderStatsDays(seq) {
  const sum = $("#stats-sum"), chart = $("#stats-chart"), note = $("#stats-note");
  const data = await window.nc.stats(statsKey, statsDays);
  if (seq !== statsSeq) return;
  const days = (data && data.days) || [];
  sum.classList.remove("hourly");
  const t = days.reduce((a, d) => ({
    coins: a.coins + d.coinsGain, spend: a.spend + d.coinsSpend, deaths: a.deaths + d.deaths,
    xp: a.xp + d.xpGain, xpLost: a.xpLost + d.xpLost, sec: a.sec + d.seconds, lv: a.lv + d.levels
  }), { coins: 0, spend: 0, deaths: 0, xp: 0, xpLost: 0, sec: 0, lv: 0 });
  sum.innerHTML = [
    statCard("เงินที่ฟาร์มได้", fmt(t.coins), "good"),
    statCard("ใช้จ่าย (ขาย/ซ่อม/ยา)", fmt(t.spend), ""),
    statCard("ตาย", t.deaths, t.deaths ? "bad" : ""),
    statCard("EXP ที่ได้", t.xp.toFixed(1) + "%", "good"),
    statCard("EXP ที่เสีย", t.xpLost.toFixed(1) + "%", t.xpLost ? "bad" : ""),
    statCard("เวลาฟาร์ม", (t.sec / 3600).toFixed(1) + " ชม.", ""),
    statCard("เลเวลอัป", t.lv, t.lv ? "good" : ""),
  ].join("");
  chart.innerHTML = chartSVG(days);
  note.textContent = data && data.name ? `${data.name} · ${data.account}` : "";
}

async function renderStatsHours(seq) {
  const sum = $("#stats-sum"), chart = $("#stats-chart"), note = $("#stats-note");
  const rows = await window.nc.statsHourly(statsKey, STATS_HOURS);
  if (seq !== statsSeq) return;
  const slots = hourSlots(rows, STATS_HOURS);
  sum.classList.add("hourly");
  const t = slots.reduce((a, d) => ({
    coins: a.coins + d.coinsGain, spend: a.spend + d.coinsSpend, deaths: a.deaths + d.deaths,
    xp: a.xp + d.xpGain, xpLost: a.xpLost + d.xpLost, sec: a.sec + d.seconds,
  }), { coins: 0, spend: 0, deaths: 0, xp: 0, xpLost: 0, sec: 0 });
  sum.innerHTML = [
    statCard("เงินที่ฟาร์มได้", fmt(t.coins), "good"),
    statCard("ใช้จ่าย", fmt(t.spend), ""),
    statCard("ตาย", t.deaths, t.deaths ? "bad" : ""),
    statCard("EXP ที่ได้", t.xp.toFixed(1) + "%", "good"),
    statCard("EXP ที่เสีย", t.xpLost.toFixed(1) + "%", t.xpLost ? "bad" : ""),
    statCard("เวลาฟาร์ม", (t.sec / 3600).toFixed(1) + " ชม.", ""),
  ].join("");
  chart.innerHTML = slots.length ? hourlySVG(slots) : `<p class="hint">ยังไม่มีข้อมูลใน 24 ชั่วโมงล่าสุด — เปิดช่องเล่นสักพักก่อน</p>`;
  const sel = $("#stats-hero");
  const who = sel && sel.selectedOptions && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : "";
  note.textContent = who ? `รายชั่วโมง · ${who}` : "รายชั่วโมง · 24 ชั่วโมงล่าสุด";
}

async function renderStats() {
  const sum = $("#stats-sum"), chart = $("#stats-chart"), note = $("#stats-note");
  const seq = ++statsSeq;
  if (!statsKey) {
    sum.innerHTML = "";
    chart.innerHTML = "";
    note.textContent = "ยังไม่มีข้อมูล — เปิดช่องเล่นสักพักก่อน";
    return;
  }
  if (statsMode === "hourly") return renderStatsHours(seq);
  return renderStatsDays(seq);
}

async function openStats() {
  closeSell();
  closeAuto();
  closeCreds();
  const list = await window.nc.statsList();
  const sel = $("#stats-hero");
  sel.innerHTML = list.length
    ? list.map((x) => `<option value="${esc(x.key)}">${esc(x.name || x.account || x.key)}</option>`).join("")
    : `<option value="">— ยังไม่มีข้อมูล —</option>`;
  const cur = S && S.slots.find((x) => x.status && x.status.hero);
  if (cur) {
    const key = `${(cur.status.account || "?")}|${(cur.status.hero.name || "?")}`;
    if (list.some((x) => x.key === key)) sel.value = key;
  }
  statsKey = sel.value || "";
  $("#stats-modal").hidden = false;
  syncModal();
  await renderStats();
}

function closeStats() {
  $("#stats-modal").hidden = true;
  syncModal();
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
  const cells = list.map((x, i) => {
    const n = i === 0 && h.potTotal ? h.potTotal.red : i === 1 && h.potTotal ? h.potTotal.blue : x.count;
    return `<span class="ico${n > 0 ? "" : " empty"}" title="${esc(x.name)} · ${n}">` +
      `<img src="${esc(x.icon)}" alt="" loading="lazy"><b>${n}</b></span>`;
  }).join("");
  return `<div class="hud-row"><span class="hud-label">ยา</span><div class="icons">${cells}</div></div>`;
}

function buffsHTML(h) {
  const list = h.buffs || [];
  if (!list.length) return "";
  const cells = list.map((b) => `<span class="ico buff${b.bad ? " bad" : ""}" title="${esc(b.title || b.k)}">` +
    (b.icon ? `<img src="${esc(b.icon)}" alt="" loading="lazy">` : "") + `<b>${esc(b.t)}</b></span>`).join("");
  return `<div class="hud-row"><span class="hud-label">บัฟ</span><div class="icons">${cells}</div></div>`;
}

function chipsHTML(h, memMB) {
  const out = [];
  if (memMB > 0) {
    out.push(`<span class="chip" title="หน่วยความจำของหน้าจอนี้ (working set)">RAM ${fmtMB(memMB)}</span>`);
    out.push(`<button class="chip btn-chip" data-act="trim" title="บีบ working set ลง standby/pagefile — Task Manager ลดลง แต่กลับมาเล่นอาจสะดุด">บีบแรม</button>`);
  }
  const w = h.weight;
  if (w && w.cap > 0) {
    const tone = w.band >= 4 ? "bad" : w.band >= 2 ? "warn" : "";
    out.push(`<span class="chip ${tone}" title="${esc(w.note || "")}">น้ำหนัก ${fmt(w.w)}/${fmt(w.cap)} · ${w.pct}%</span>`);
  }
  const d = (h.dur || [])[0];
  if (d && d.v <= 20) {
    const nm = esc(SLOT_NAME[d.slot] || d.slot);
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
    // what the support is set to, so the safe-support button has a visible result
    if (a.sup && a.mode === "support") {
      const d = { close: "ชิด", mid: "ใกล้", far: "เว้น" }[a.sup.dist] || a.sup.dist;
      const w = a.sup.warp ? (a.sup.pay ? "วาร์ปจ่าย" : "วาร์ป") : "ไม่ข้ามแมพ";
      out.push(`<span class="chip" title="${esc(supSummary(a))}">ซัพ ${esc(d)} · ${esc(w)}</span>`);
    }
  }
  if (h.ch) out.push(`<span class="chip">CH ${esc(h.ch)}${h.rtt != null ? " · " + h.rtt + "ms" : ""}</span>`);
  if (h.wake && h.wake.active) {
    out.push(`<span class="chip warn" title="${esc(h.wake.message || "เกมถือจอค้างไว้")}">จอค้าง</span>`);
    out.push(`<button class="chip btn-chip" data-act="wakeoff" title="ปล่อยให้หน้าจอดับตาม Windows · AUTO ยังฟาร์มต่อ">ปล่อยจอ</button>`);
  }
  if (h.coins) out.push(`<span class="chip">เหรียญ ${esc(h.coins)}</span>`);
  if (h.dead) out.push(`<span class="chip bad">ตาย · รอฟื้น</span>`);
  else if (h.sit) out.push(`<span class="chip">นั่งพัก</span>`);
  return out.join("");
}

function sigOf(slot) {
  const st = slot.status || {};
  const a = st.hero && st.hero.autoSet;
  return [slot.open, slot.parked, slot.mobile, slot.asleep, slot.safety, slot.defend, slot.savedUser, st.kind, st.account,
    st.hero && st.hero.name, st.hero && st.hero.lv, st.hero && st.hero.job,
    st.hero && st.hero.auto, st.online, st.badgeBad, st.badge, st.map, st.error, st.psave, st.mobileOn, st.gfx,
    a ? [a.mode, a.supFight, a.supLock, (a.party || []).map((p) => p.key).join(","), a.on, a.fix, a.fixAt, a.buy, a.red, a.blue, a.at,
      a.supportJob, a.hasPack, a.farm ? a.farm.boss : "", a.sup ? [a.sup.dist, a.sup.warp, a.sup.pay, a.sup.heal].join(":") : ""].join(":") : ""].join("|");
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
    return `<div class="empty"><p>ยังไม่ล็อกอิน</p>
      <button class="btn primary" data-act="focus">ไปที่จอเพื่อล็อกอิน</button>
      <button class="btn" data-act="autologin" title="ใช้บัญชีที่จำไว้กรอกฟอร์มให้ (ถ้าเกมมี captcha ต้องกดเอง)">ล็อกอินอัตโนมัติ</button>
      <p>${esc(st.account || "")}</p>
      <p class="hint">บัญชีที่จำ: ${esc(slot.savedUser || "—")}</p>
      <button class="btn tiny ghost" data-act="creds">บัญชีที่จำไว้</button></div>`;
  }
  if (kind === "intro") {
    return `<div class="empty"><p>หน้าแรก / กำลังโหลดเกม…</p></div>`;
  }
  if (kind === "lobby") {
    return `<div class="who"><b>${esc(st.account || "ล็อบบี้")}</b></div>
      <div class="kv"><span>สถานะ</span><b>เลือกตัวละคร / เข้าเล่น</b></div>
      <div class="rowline"><span class="hud-label">บัญชี</span><span class="spacer"></span><button class="btn tiny ghost" data-act="creds">บัญชี…</button><button class="btn tiny ghost" data-act="logout">ลืมบัญชี</button></div>`;
  }
  if (kind === "error") {
    return `<div class="empty"><p>หน้าจอมีปัญหา</p><button class="btn" data-act="reload">รีโหลดจอ</button></div>`;
  }
  if (hero) {
    const a = hero.autoSet;
    // the safe-support preset counts as "took" only when every part is what it promises
    const safeOn = !!(a && a.sup) && a.sup.dist === "close" && !!a.sup.warp === !!a.hasPack && !!slot.safety && !!slot.defend;
    const supBossOn = !!(a && a.mode === "support" && a.supFight && a.farm && a.farm.boss);
    return `<div class="who"><b>${esc(hero.name)}</b><span>Lv ${esc(hero.lv)} · ${esc(hero.job)}</span></div>
      <div class="kv"><span>บัญชี</span><b>${esc(st.account || "—")}</b></div>
      <div class="kv"><span>แผนที่</span><b>${esc(st.map || "—")}</b></div>
      <div class="rowline"><span class="hud-label">ภาพ</span><div class="seg">${segHTML(st.gfx)}</div><span class="spacer"></span><button class="btn tiny ghost" data-act="creds" title="จำ/ดูบัญชีของช่องนี้">บัญชี…</button><button class="btn tiny ghost" data-act="logout" title="ออกจากระบบของช่องนี้ เพื่อสลับบัญชี">ลืมบัญชี</button></div>
      <div class="rowline"><span class="hud-label">AUTO</span><span class="note">${esc(autoSummary(hero.autoSet))}</span><span class="spacer"></span><button class="btn tiny ${hero.auto ? "on" : ""}" data-act="auto" data-on="${hero.auto ? 1 : 0}" title="เปิด/ปิดออโต้ฟาร์ม (เหมือนกด Z)">AUTO: ${hero.auto ? "เปิด" : "ปิด"}</button><button class="btn tiny ${slot.safety ? "on" : ""}" data-act="safety" data-on="${slot.safety ? 1 : 0}" title="HP ≤40% หรือ SP ≤20% ให้ดื่มยาให้เอง (ตัวซัพเดินตามแล้วไม่ดื่มยา)">ยา: ${slot.safety ? "เปิด" : "ปิด"}</button><button class="btn tiny ${a && a.farm && a.farm.boss ? "on" : ""}" data-act="boss" data-on="${a && a.farm && a.farm.boss ? 1 : 0}" title="โฟกัสตีบอสก่อน (ค่าของเกม: 'ตีบอสด้วย') — มอนที่กำลังตีเราจะมาก่อนตามระบบเกม">บอส: ${a && a.farm && a.farm.boss ? "เปิด" : "ปิด"}</button><button class="btn tiny ghost" data-act="autocfg" title="ตั้งค่า AUTO ทั้งชุดจากหน้านี้ (ฟาร์ม/ยา/หยุด/ซัพ)">AUTO…</button><button class="btn tiny ghost" data-act="sell" title="ตั้งค่าขายของ/ซื้อยา/ซ่อม จากหน้านี้">ขาย/ซื้อ</button><button class="btn tiny ghost" data-act="autoset" title="เปิดหน้าตั้งค่า AUTO ของเกม: ซ่อมที่เมือง ขายของ เติมยา">ในเกม</button></div>
      ${hero.autoSet ? `<div class="rowline"><span class="hud-label">โหมด</span>${autoModeHTML(hero.autoSet)}<span class="spacer"></span>${followHTML(hero.autoSet)}<button class="btn tiny ${slot.defend ? "on" : ""}" data-act="defend" data-on="${slot.defend ? 1 : 0}" title="เพื่อนอยู่คนละแมพ → สลับเป็นโฟม์ฟาร์มให้ตีป้องกันตัว แล้วกลับเป็นซัพเมื่อเพื่อนกลับ">กันตัว: ${slot.defend ? "เปิด" : "ปิด"}</button><button class="btn tiny ghost safe ${safeOn ? "on" : ""}" data-act="safesup" title="ตั้งซัพให้ปลอดภัย: มีแพ็ก = วาร์ปตามเพื่อน · ไม่มีแพ็ก = ไม่เดินข้ามแมพ + เปิดยาฉุกเฉิน + กันตัว&#10;ตอนนี้: ${esc(supSummary(hero.autoSet))}">ซัพปลอดภัย${safeOn ? " ✓" : ""}</button><button class="btn tiny ghost ${supBossOn ? "on" : ""}" data-act="supboss" title="ตั้งให้ช่วยรุมบอส: โหมดซัพ+ช่วยตี และเปิด 'ตีบอสด้วย' — บอสในระยะเพื่อนจะถูกโฟกัส">ซัพ+บอส</button></div>` : ""}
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
  const canPsave = kind === "game";
  const psaveTitle = psave ? "ปลุก: ออกจากโหมดจอมืด และคืนโหมดจอเดิม (มือถือ/PC)" : "พักจอ: สลับเป็นมือถือให้อัตโนมัติ แล้วเข้าโหมดจอมืดของเกม";
  let footer;
  if (asleep) {
    footer = `<button class="btn primary grow" data-act="wake">ปลุก</button>
      <button class="btn danger" data-act="close">ลืมช่องนี้</button>`;
  } else if (!slot.open) {
    footer = `<button class="btn primary grow" data-act="open">เปิดช่อง ${slot.n}</button>`;
  } else {
    footer = `<button class="btn grow" data-act="focus">โฟกัส</button>
      <button class="btn ${psave ? "primary" : ""}" data-act="psave" data-on="${psave ? 1 : 0}" title="${esc(psaveTitle)}" ${(canPsave || psave) ? "" : "disabled"}>${psave ? "ปลุก" : "พักจอ"}</button>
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
      ${st.hero && st.hero.auto && autoModeName(st.hero.autoSet) ? `<span class="badge good">${esc(autoModeName(st.hero.autoSet))}</span>` : ""}
      <span class="spacer"></span>
      <button class="btn ghost ${slot.mobile ? "on" : ""}" data-act="mobile" data-on="${slot.mobile ? 1 : 0}" ${asleep ? "disabled" : ""} title="สลับ HUD มือถือของเกม (ตั้งค่าเดียวกับ ESC > ตั้งค่า > ปุ่มแบบมือถือ)">มือถือ: ${slot.mobile ? "เปิด" : "ปิด"}</button>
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
  $("#rest-all").disabled = !S.slots.some((s) => s.open && kindOf(s) === "game" && !(s.status && s.status.psave));
  $("#wake-all").disabled = !S.slots.some((s) => s.asleep || (s.open && s.status && s.status.psave));
  const lg = $("#logging");
  if (lg) {
    lg.textContent = `log: ${S.app.logging ? "เปิด" : "ปิด"}`;
    lg.classList.toggle("on", !!S.app.logging);
  }
  const nb = $("#notify");
  if (nb) {
    const on = notifyOn(S.app);
    nb.textContent = `แจ้งเตือน: ${on ? "เปิด" : "ปิด"}`;
    nb.classList.toggle("on", on);
    nb.setAttribute("aria-pressed", on ? "true" : "false");
  }
  $("#meta").textContent = `v${S.app.version} · ${S.app.maxSlots} จอ · RAM ${fmtMB(S.app.memMB)} · ${S.app.gameUrl}`;
}

async function apply(promise, message) {
  try {
    const r = await promise;
    // replies come in two shapes: { ok, state } and a plain snapshot; never let the
    // second shape replace S with something that has no slots
    const state = r && r.state ? r.state : (r && r.slots ? r : null);
    if (state) { S = state; render(); }
    const bad = !!(r && r.ok === false);
    if (bad) {
      toast("ทำไม่สำเร็จ · ช่องอาจปิดหรือกำลังทำงานอื่นอยู่");
      return false;
    }
    if (message) toast(typeof message === "function" ? message(r, state) : message);
    return true;
  } catch (e) {
    toast("ทำไม่สำเร็จ");
    return false;
  }
}

function slotNow(state, n) {
  return state && state.slots ? state.slots.find((x) => x.n === n) : null;
}

function heroNow(state, n) {
  const slot = slotNow(state, n);
  return slot && slot.status ? slot.status.hero : null;
}

// replies come in two shapes: { ok, state } (autocfg/sellcfg/trim) and a plain
// snapshot (safety/defend/…). Returns the snapshot or null.
function snapState(r) {
  if (!r) return null;
  if (r.state) return r.state;
  return r.slots ? r : null;
}

document.addEventListener("change", (e) => {
  const sel = e.target.closest('[data-act="follow"]');
  if (!sel) return;
  const card = sel.closest(".card");
  const n = card ? Number(card.dataset.n) : 0;
  if (n) {
    const name = sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].textContent : "";
    apply(window.nc.autocfg(n, { supLock: sel.value }), "ติดตาม: " + name);
  }
});

document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const act = btn.dataset.act;
  const card = btn.closest(".card");
  const n = card ? Number(card.dataset.n) : 0;
  if (!n) return;
  const nc = window.nc;
  if (act === "open") apply(nc.open(n), `กำลังเปิดช่อง ${n}…`);
  else if (act === "focus") apply(nc.focus(n));
  else if (act === "sleep") apply(nc.sleep(n), `ช่อง ${n} หลับแล้ว · คืนแรม`);
  else if (act === "wake") apply(nc.wake(n), `กำลังปลุกช่อง ${n}…`);
  else if (act === "psave") {
    const want = btn.dataset.on !== "1";
    apply(nc.psave(n, want), want
      ? `พักจอช่อง ${n} แล้ว · จอมืด AUTO ยังทำงาน`
      : `ปลุกช่อง ${n} แล้ว · คืนโหมดจอเดิม`);
  }
  else if (act === "gfx") {
    const modes = { auto: "อัตโนมัติ", high: "สูง", mid: "กลาง", low: "ต่ำ" };
    apply(nc.gfx(n, btn.dataset.mode), `ภาพ: ${modes[btn.dataset.mode] || btn.dataset.mode}`);
  }
  else if (act === "autoset") apply(nc.autoset(n), "เปิดหน้าตั้งค่า AUTO ในเกมแล้ว");
  else if (act === "sell") openSell(n);
  else if (act === "autocfg") openAuto(n);
  else if (act === "safesup") {
    // support that does not walk through maps: with the pack it warps after the friend,
    // without it it stays put; the emergency potion covers the walk it still does
    const slot0 = S && S.slots.find((x) => x.n === n);
    const a0 = slot0 && slot0.status && slot0.status.hero && slot0.status.hero.autoSet;
    const pay = !!(a0 && a0.hasPack);
    btn.disabled = true;
    try {
      // the preset's promise: warp/potion/defend + close follow distance, nothing else
      // (it must not touch farm.range/farm.radius — those are the user's own setting)
      const r1 = await nc.autocfg(n, { sup: { warp: pay, pay: pay, dist: "close" } });
      await nc.safety(n, true); // plain snapshot, taken before กันตัว flips
      const r3 = await nc.defend(n, true); // plain snapshot taken after it flips
      const state = snapState(r3) || snapState(r1);
      if (state) { S = state; render(); }
      // read back what the game reports, so a preset that did not take says so
      const a1 = heroNow(state, n) && heroNow(state, n).autoSet;
      const sup = a1 && a1.sup;
      const slot1 = slotNow(state, n);
      const miss = [];
      if (!r1 || r1.ok === false) miss.push("บันทึกค่า");
      if (!sup || sup.dist !== "close") miss.push("ระยะชิด");
      if (!sup || !!sup.warp !== pay) miss.push("วาร์ป");
      if (!slot1 || !slot1.safety) miss.push("ยาฉุกเฉิน");
      if (!slot1 || !slot1.defend) miss.push("กันตัว");
      if (miss.length) {
        toast("ตั้งซัพแล้ว แต่ยังไม่ติด: " + miss.join(" · "));
      } else {
        const tail = a1 && !a1.supportJob ? " · ตัวนี้ยังไม่ได้เป็นซัพ" : "";
        toast((pay ? "ซัพปลอดภัย ✓ วาร์ปตาม · ระยะชิด · ยาฉุกเฉิน · กันตัว" : "ซัพปลอดภัย ✓ ไม่ข้ามแมพ · ระยะชิด · ยาฉุกเฉิน · กันตัว") + tail);
      }
    } catch (e) {
      toast("ตั้งซัพไม่สำเร็จ");
    } finally {
      btn.disabled = false;
    }
  }
  else if (act === "supboss") {
    const slot0 = S && S.slots.find((x) => x.n === n);
    const a0 = slot0 && slot0.status && slot0.status.hero && slot0.status.hero.autoSet;
    const supJob = !!(a0 && a0.supportJob);
    apply(nc.autocfg(n, supJob ? { mode: "support", supFight: true, farm: { boss: true } } : { farm: { boss: true } }),
      supJob ? "ซัพ+บอส ✓ โหมดซัพ+ช่วยตี · เปิดตีบอส" : "เปิดตีบอสให้แล้ว · ตัวนี้ไม่ใช่สายซัพ");
  }
  else if (act === "trim") apply(nc.trim(n), `บีบแรมช่อง ${n} แล้ว`);
  else if (act === "creds") openCreds(n);
  else if (act === "auto") {
    const want = btn.dataset.on !== "1";
    apply(nc.auto(n, want), `AUTO: ${want ? "เปิด" : "ปิด"}`);
  }
  else if (act === "boss") {
    const want = btn.dataset.on !== "1";
    apply(nc.autocfg(n, { farm: { boss: want } }), want ? "ตีบอส: เปิด — AUTO จะโฟกัสบอสก่อน" : "ตีบอส: ปิด");
  }
  else if (act === "safety") {
    const want = btn.dataset.on !== "1";
    apply(nc.safety(n, want), `ยาฉุกเฉิน: ${want ? "เปิด" : "ปิด"}`);
  }
  else if (act === "defend") {
    const want = btn.dataset.on !== "1";
    apply(nc.defend(n, want), want
      ? "กันตัว: เปิด (เพื่อนออกแมพ → สลับฟาร์มให้)"
      : "กันตัว: ปิด");
  }
  else if (act === "automode") {
    const m = btn.dataset.mode;
    apply(nc.autocfg(n, m === "farm" ? { mode: "farm" } : { mode: "support", supFight: m === "sf" }),
      m === "farm" ? "โหมด: ฟาร์ม" : m === "sf" ? "โหมด: ซัพ + ตี" : "โหมด: ซัพ");
  }
  else if (act === "autologin") {
    btn.disabled = true;
    try {
      const r = await nc.autologin(n);
      const why = r && r.why;
      if (r && r.ok) toast("ส่งฟอร์มเข้าสู่ระบบแล้ว");
      else if (why === "captcha") toast("เกมมี captcha — ต้องล็อกอินเอง");
      else if (why === "nocreds") toast("ยังไม่จำบัญชีนี้");
      else if (why === "already") toast("ล็อกอินอยู่แล้ว");
      else toast("ล็อกอินอัตโนมัติไม่สำเร็จ");
      const state = snapState(r);
      if (state) { S = state; render(); }
    } catch (e) {
      toast("ล็อกอินอัตโนมัติไม่สำเร็จ");
    } finally {
      btn.disabled = false;
    }
  }
  else if (act === "logout") { if (confirm("ลืมบัญชีของช่องนี้? ต้องล็อกอินใหม่เพื่อเปลี่ยนบัญชี")) apply(nc.logout(n), "ออกจากระบบแล้ว — ล็อกอินบัญชีอื่นได้"); }
  else if (act === "reload") apply(nc.reload(n), `รีโหลดช่อง ${n} แล้ว`);
  else if (act === "close") apply(nc.close(n), `ปิดช่อง ${n} แล้ว`);
  else if (act === "mobile") {
    const want = btn.dataset.on !== "1";
    apply(nc.mobile(n, want), `มือถือ: ${want ? "เปิด" : "ปิด"}`);
  }
  else if (act === "wakeoff") apply(nc.screenAwake(n, false), "ปล่อยจอแล้ว · หน้าจอดับได้ตาม Windows");
});

$("#open-all").addEventListener("click", async () => {
  if (!S) return;
  let n = 0;
  for (const s of S.slots) if (!s.open) { await (s.asleep ? window.nc.wake(s.n) : window.nc.open(s.n)); n++; }
  toast(n ? `กำลังเปิด ${n} ช่อง…` : "ทุกช่องเปิดอยู่แล้ว");
});

$("#sleep-all").addEventListener("click", async () => {
  if (!S) return;
  let n = 0;
  for (const s of S.slots) if (s.open) { await window.nc.sleep(s.n); n++; }
  toast(n ? `หลับ ${n} ช่องแล้ว · คืนแรม` : "ไม่มีช่องที่เปิดอยู่");
});

$("#rest-all").addEventListener("click", async () => {
  if (!S) return;
  let n = 0;
  for (const s of S.slots) {
    if (s.open && kindOf(s) === "game" && !(s.status && s.status.psave)) {
      const r = await window.nc.psave(s.n, true);
      if (!r || r.ok !== false) n++;
    }
  }
  toast(n ? `พักจอ ${n} ช่องแล้ว · จอมืด` : "พักจอไม่ได้ (ต้องอยู่ในเกม และยังไม่ถูกพักอยู่)");
});

$("#wake-all").addEventListener("click", async () => {
  if (!S) return;
  let n = 0;
  for (const s of S.slots) {
    if (s.asleep) { await window.nc.wake(s.n); n++; }
    else if (s.open && s.status && s.status.psave) {
      const r = await window.nc.psave(s.n, false);
      if (!r || r.ok !== false) n++;
    }
  }
  toast(n ? `ปลุก ${n} ช่องแล้ว` : "ไม่มีช่องที่ถูกพักจอหรือหลับไว้");
});

$("#logs").addEventListener("click", () => window.nc.openLogs());

$("#logging").addEventListener("click", async () => {
  if (!S) return;
  const want = !S.app.logging;
  const r = await window.nc.logging(want);
  const st = r && r.state ? r.state : r;
  if (st && st.slots) { S = st; render(); }
  toast(`log: ${want ? "เปิด" : "ปิด"}${want ? " — เริ่มบันทึกแล้ว" : " — หยุดบันทึก"}`);
});

$("#notify").addEventListener("click", () => {
  if (!S) return;
  const want = !notifyOn(S.app);
  apply(window.nc.notify(!notifyOn(S.app)), `แจ้งเตือน: ${want ? "เปิด" : "ปิด"}`);
});

$("#sell-close").addEventListener("click", closeSell);
$("#sell-cancel").addEventListener("click", closeSell);
$("#sell-save").addEventListener("click", async () => {
  if (!sellSlot) return;
  const n = sellSlot;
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
  const res = await window.nc.sellcfg(n, patch);
  if (sellSlot !== n || $("#sell-modal").hidden) return;
  if (res && res.state) { S = res.state; render(); }
  if (res && res.ok) { $("#sell-note").textContent = "ชุดเดียวกับหน้าตั้งค่า AUTO ของเกม"; closeSell(); toast("บันทึกการขาย/ซื้อแล้ว"); }
  else { $("#sell-note").textContent = "บันทึกไม่สำเร็จ — ช่องปิดหรือยังไม่พร้อม"; toast("บันทึกการขาย/ซื้อไม่สำเร็จ"); }
});
$("#sell-modal").addEventListener("click", (e) => {
  if (e.target.id === "sell-modal") closeSell();
});

$("#auto-close").addEventListener("click", closeAuto);
$("#auto-cancel").addEventListener("click", closeAuto);
$("#auto-save").addEventListener("click", async () => {
  if (!autoSlot) return;
  const n = autoSlot;
  if (!window.NCAutoPanel || !$("#auto-body").querySelector("[data-path]")) { closeAuto(); return; }
  const patch = window.NCAutoPanel.read($("#auto-body"));
  const sell = patch.sell;
  delete patch.sell;
  let state = null;
  let ok = true;
  if (sell) {
    const r = await window.nc.sellcfg(n, sell);
    if (autoSlot !== n || $("#auto-modal").hidden) return;
    ok = ok && !!(r && r.ok);
    if (r && r.state) state = r.state;
  }
  if (Object.keys(patch).length) {
    const r = await window.nc.autocfg(n, patch);
    if (autoSlot !== n || $("#auto-modal").hidden) return;
    ok = ok && !!(r && r.ok);
    if (r && r.state) state = r.state;
  }
  if (state) { S = state; render(); }
  if (ok) { $("#auto-note").textContent = "ชุดเดียวกับหน้าตั้งค่า AUTO ของเกม"; closeAuto(); toast("บันทึก AUTO แล้ว"); }
  else { $("#auto-note").textContent = "บันทึกไม่สำเร็จ — ช่องปิดหรือยังไม่พร้อม"; toast("บันทึก AUTO ไม่สำเร็จ"); }
});
$("#auto-modal").addEventListener("click", (e) => {
  if (e.target.id === "auto-modal") closeAuto();
});
$("#auto-body").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-auto-act]");
  if (!b || !autoSlot || b.disabled) return;
  const n = autoSlot;
  const act = b.dataset.autoAct;
  const isSpot = act.indexOf("spot-") === 0;
  b.disabled = true;
  try {
    const r = isSpot
      ? await window.nc.spot(n, act === "spot-save" ? "save" : act === "spot-clear" ? "clear" : "go")
      : await window.nc.life(n, act === "life-open" ? "open" : "stop");
    const state = r && r.state ? r.state : null;
    if (state) { S = state; render(); }
    if (r && r.ok) {
      if (!isSpot) {
        toast(act === "life-open" ? "เปิดหน้าอาชีพเสริมแล้ว" : "หยุด AUTO อาชีพเสริมแล้ว");
        if (act === "life-stop") {
          const info = document.querySelector('#auto-body [data-f="life-info"]');
          if (info) info.textContent = "ปิดอยู่";
        }
        return;
      }
      toast(act === "spot-save" ? "บันทึกจุดฟาร์มนี้แล้ว" : act === "spot-clear" ? "ลบจุดฟาร์มแล้ว" : "กำลังไปจุดฟาร์ม…");
      const slot = state && state.slots ? state.slots.find((x) => x.n === n) : null;
      const sp = slot && slot.status && slot.status.hero && slot.status.hero.autoSet && slot.status.hero.autoSet.spot;
      const info = document.querySelector('#auto-body [data-f="spot-info"]');
      if (info) info.textContent = sp && sp.map ? `${sp.name || sp.map} · x ${sp.x}, y ${sp.y}` : "ยังไม่ได้บันทึกจุดฟาร์ม";
    } else {
      toast(isSpot
        ? (act === "spot-go" ? "ไปจุดฟาร์มไม่ได้ (ยังไม่มีจุดหรือยังไม่พร้อม)" : "ทำไม่สำเร็จ · ต้องมี AUTO Premium และอยู่ในเกม")
        : "ทำไม่สำเร็จ · ต้องอยู่ในเกม");
    }
  } catch (e) {
    toast("ทำไม่สำเร็จ");
  } finally {
    b.disabled = false;
  }
});

$("#stats").addEventListener("click", openStats);
$("#stats-close").addEventListener("click", closeStats);
$("#stats-cancel").addEventListener("click", closeStats);
$("#stats-tabs").addEventListener("click", (e) => {
  const h = e.target.closest("[data-mode]");
  if (h) {
    statsMode = "hourly";
    for (const x of document.querySelectorAll("#stats-tabs .segbtn")) x.classList.toggle("on", x === h);
    renderStats();
    return;
  }
  const b = e.target.closest("[data-days]");
  if (!b) return;
  statsMode = "days";
  statsDays = Number(b.dataset.days) || 7;
  for (const x of document.querySelectorAll("#stats-tabs .segbtn")) x.classList.toggle("on", x === b);
  renderStats();
});
$("#stats-csv").addEventListener("click", async () => {
  if (!statsKey) { toast("ยังไม่มีข้อมูลให้ดาวน์โหลด"); return; }
  const btn = $("#stats-csv");
  btn.disabled = true;
  try {
    const r = await window.nc.statsCsv(statsKey, statsDays);
    if (r && r.ok && r.path) toast("บันทึก CSV แล้ว: " + r.path);
    else toast("ดาวน์โหลด CSV ไม่สำเร็จ" + (r && r.why ? " (" + r.why + ")" : ""));
  } catch (e) {
    toast("ดาวน์โหลด CSV ไม่สำเร็จ");
  } finally {
    btn.disabled = false;
  }
});
$("#stats-hero").addEventListener("change", () => {
  statsKey = $("#stats-hero").value || "";
  renderStats();
});
$("#stats-modal").addEventListener("click", (e) => {
  if (e.target.id === "stats-modal") closeStats();
});

$("#creds-close").addEventListener("click", closeCreds);
$("#creds-cancel").addEventListener("click", closeCreds);
$("#creds-save").addEventListener("click", async () => {
  if (!credsSlot) return;
  const n = credsSlot;
  const res = await window.nc.credsSet(n, $("#cred-user").value.trim(), $("#cred-pass").value);
  if (res && res.state) { S = res.state; render(); }
  if (res && res.ok) { closeCreds(); toast("จำบัญชีของช่อง " + n + " แล้ว"); return; }
  $("#creds-note").textContent = "บันทึกไม่สำเร็จ (เครื่องนี้เข้ารหัสไม่ได้)";
  toast("บันทึกบัญชีไม่สำเร็จ — เครื่องนี้เข้ารหัสไม่ได้");
});
$("#creds-clear").addEventListener("click", async () => {
  if (!credsSlot) return;
  const res = await window.nc.credsClear(credsSlot);
  if (res && res.state) { S = res.state; render(); }
  closeCreds();
  toast(res && res.ok === false ? "ลืมบัญชีไม่สำเร็จ" : "ลืมบัญชีแล้ว — ต้องล็อกอินใหม่");
});
$("#cred-show").addEventListener("change", () => {
  $("#cred-pass").type = $("#cred-show").checked ? "text" : "password";
});
$("#creds-modal").addEventListener("click", (e) => {
  if (e.target.id === "creds-modal") closeCreds();
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!$("#sell-modal").hidden) closeSell();
  if (!$("#auto-modal").hidden) closeAuto();
  if (!$("#creds-modal").hidden) closeCreds();
  if (!$("#stats-modal").hidden) closeStats();
});

(async () => {
  S = await window.nc.getState();
  render();
  window.nc.onUpdate((next) => { S = next; render(); });
})();
