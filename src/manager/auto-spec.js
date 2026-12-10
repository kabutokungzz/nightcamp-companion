/*
 * NCAutoSpec — the AUTO settings form as data, grouped into tabs.
 *
 * The game's AUTO Premium has 12 pages; this form keeps the same settings and adds the
 * app's own support/defend controls. A plain browser script (no imports, no build step):
 *
 *   window.NCAutoTabs = [{ id, title, note? }, ...]
 *   window.NCAutoSpec = [{ tab, id, title, premium?, note?, rows: [...] }, ...]
 *
 * Row types (see auto-panel.js):
 *   bool | select | gear | number | time | pct
 *   section.dynamic = "skills"  -> one delay row per hero skill (values.skills)
 *   section.custom  = "spot"    -> saved spot + save/clear/go buttons
 *
 * Paths are relative to the hero's autoSet:
 *   farm.*                        NC.Auto.set (free AUTO)
 *   mode, supFight, supLock       NC.Auto.set
 *   sup.*                         dist / heal / warp / pay
 *   sell.*                        NC.AutoPremium.cfg().sell
 *   sell.gearBy.<group>           rarity per gear group ("" | common | rare | epic | legend)
 *   sell.rowsBy.<group>           option rows kept per group (weapon 2..5, others 1..5)
 *   sell.xgrp.<opt|polish|rune|card>   "sell" = sell the whole group
 *   fall.*, low.*, tix.*, hop.*, stop.*
 *   spot.go, stuck.*, walkPot.*, hunt.*, nonstop.*, skillMode, skillGap.<skillId>
 *
 * Units:
 *   hpPot/spPot/low.at/walkPot.at/sell.at/sell.fixAt/sup.heal   0..1 (shown as %)
 *   stop.at                     minutes of the day, 0..1425, step 15
 *   farm.radius                 px, 200..2000, step 100
 *   sell.red/blue               bottles, 0..300, step 10
 *   skillGap.<id>               seconds, 0..60, step 0.5 (0 = AUTO's own)
 *
 * premium: true means the row/section does nothing without the AUTO Premium pack. The app
 * never unlocks it; the game's own cfg()/put() and the server decide what runs.
 */
"use strict";

window.NCAutoTabs = [
  { id: "farm", title: "ฟาร์ม" },
  { id: "pot", title: "ยา" },
  { id: "support", title: "ซัพ" },
  { id: "death", title: "ตาย/กลับ" },
  { id: "sell", title: "ขาย/ซื้อ" },
  { id: "filter", title: "กรองขาย" },
  { id: "loot", title: "เก็บของ" },
  { id: "skill", title: "สกิล" },
  { id: "spot", title: "จุดฟาร์ม" },
  { id: "smart", title: "ขั้นสูง" },
  { id: "life", title: "อาชีพเสริม" },
  { id: "time", title: "เวลา/ช่อง" },
];

const GEAR_OPTS = [["", "ไม่ขาย"], ["common", "ธรรมดา"], ["rare", "ถึงหายาก"], ["epic", "ถึงมหากาพย์"], ["legend", "ถึงตำนาน"]];
const SIZE_OPTS = [["auto", "อัตโนมัติ"], ["s", "เล็ก"], ["m", "กลาง"], ["l", "ใหญ่"]];
const ROWS_OPTS = [1, 2, 3, 4, 5].map((n) => [n, n === 5 ? "ขายได้หมด" : n + " แถว"]);
const GEAR_ROWS = [
  ["weapon", "อาวุธ"], ["hat", "หมวก"], ["top", "เสื้อ"], ["pants", "กางเกง/รองเท้า"],
  ["cape", "ผ้าคลุม"], ["shield", "โล่"], ["acc", "เครื่องประดับ"], ["glasses", "แว่น"],
];

window.NCAutoSpec = [
  // ---------------------------------------------------------------- ฟาร์ม (free AUTO)
  {
    tab: "farm", id: "fight", title: "การต่อสู้", premium: false,
    rows: [
      { path: "farm.boss", label: "ตีบอสด้วย", type: "bool" },
      { path: "farm.retaliate", label: "ตีสวนมอนที่รุม", type: "bool" },
      { path: "farm.share", label: "ไม่แย่งมอนคนอื่น", type: "bool" },
      { path: "farm.group", label: "เกาะกลุ่มปาร์ตี้", type: "bool" },
      { path: "farm.flee", label: "ถอยเมื่อเลือดน้อย", type: "bool", hint: "ถอยออกจากฝูงเมื่อยังดื่มยาไม่ได้" },
      { path: "farm.stand", label: "ยืนตีอยู่กับที่", type: "bool", hint: "ไม่เดินไล่มอน" },
      { path: "farm.frenzy", label: "กดบ้าคลั่งให้", type: "bool", hint: "ระหว่างคลั่งจะตีธรรมดา" },
      { path: "farm.cycleBlade", label: "วนธาตุดาบ", type: "bool", hint: "กดใส่ธาตุดาบซ้ำทุกครั้งที่พร้อม" },
    ],
  },
  {
    tab: "farm", id: "walk", title: "เดิน / เก็บของ", premium: false,
    rows: [
      { path: "farm.loot", label: "เดินเก็บของดรอป", type: "bool" },
      { path: "farm.lootWhen", label: "เก็บของเมื่อ", type: "select", options: [["fight", "จบรอบตี"], ["near", "เห็นปุ๊บเก็บ"]] },
      { path: "farm.range", label: "ระยะล่า", type: "select", options: [["map", "ทั้งแมพ"], ["near", "รอบตัว"]] },
      { path: "farm.radius", label: "รัศมีรอบตัว (px)", type: "number", min: 200, max: 2000, step: 100, hint: "ใช้เมื่อเลือก 'รอบตัว'" },
      { path: "farm.rest", label: "นั่งพักเมื่อ HP/SP ต่ำ", type: "bool", hint: "เมื่อยาหมดและไม่มีมอนใกล้" },
      { path: "farm.questIn", label: "ส่งเควสเมื่อครบ", type: "bool" },
      { path: "farm.rise", label: "ล้มแล้วใช้ใบเกิดที่เดิม", type: "bool" },
      { path: "farm.warpOut", label: "HP ต่ำใช้ใบวาปกลับค่าย", type: "bool" },
    ],
  },
  {
    tab: "farm", id: "skills", title: "สกิลใน AUTO", premium: false,
    rows: [
      { path: "farm.skills", label: "ใช้สกิล", type: "bool" },
      { path: "farm.skillOnly", label: "ใช้สกิลอย่างเดียว", type: "bool", hint: "ไม่ตีธรรมดา · กิน SP และยาฟ้ามากขึ้น" },
    ],
    note: "ลำดับ/ดีเลย์สกิลอยู่ในแท็บสกิล · บัฟค้างและน้ำมันตั้งในเกม",
  },

  // ---------------------------------------------------------------- ยา
  {
    tab: "pot", id: "potion", title: "ยา", premium: false,
    rows: [
      { path: "farm.hpPot", label: "ดื่มยาแดงเมื่อ HP ≤", type: "pct", min: 0, max: 1, step: 0.05, hint: "0 = ไม่ใช้ยา · มีแพ็กปรับได้ทีละ 5%" },
      { path: "farm.spPot", label: "ดื่มยาฟ้าเมื่อ SP ≤", type: "pct", min: 0, max: 1, step: 0.05 },
      { path: "walkPot.on", label: "ดื่มยาแดงระหว่างเดิน/วาร์ป", type: "bool", premium: true, hint: "ของรอบขายและตอนตายแล้วกลับ" },
      { path: "walkPot.at", label: "ระหว่างทาง ดื่มเมื่อ HP ≤", type: "pct", premium: true, options: [[0.3, "30%"], [0.4, "40%"], [0.5, "50%"], [0.6, "60%"], [0.7, "70%"]] },
    ],
  },
  {
    tab: "pot", id: "tickets", title: "ตั๋วคูณ", premium: true,
    note: "ต่อใบคูณใบใหม่เองเมื่อใบเดิมหมด",
    rows: [
      { path: "tix.exp", label: "ต่อใบคูณ EXP", type: "bool" },
      { path: "tix.job", label: "ต่อใบคูณ Job", type: "bool" },
      { path: "tix.drop", label: "ต่อใบคูณ Drop", type: "bool" },
    ],
  },

  // ---------------------------------------------------------------- ซัพพอร์ต (ของแอป)
  {
    tab: "support", id: "support", title: "ซัพพอร์ต", premium: false,
    note: "ใช้กับอาชีพสายซัพพอร์ต · ไม่ต้องมีแพ็ก",
    rows: [
      { path: "mode", label: "โหมดออโต้", type: "select", options: [["farm", "ฟาร์ม"], ["support", "ซัพพอร์ต"]] },
      { path: "supFight", label: "ซัพแล้วช่วยตี", type: "bool", hint: "ว่างจากฮีล/บัฟแล้วช่วยตีมอนรอบเพื่อน" },
      { path: "supLock", label: "ล็อกเพื่อนที่ตาม", type: "select", optionsFrom: "party", options: [["", "อัตโนมัติ (หัวตี้/ใกล้สุด)"]], hint: "คลิกที่ตัวเพื่อนในเกมแล้วเลือก 'ตามซัพคนนี้'" },
      { path: "sup.dist", label: "ระยะเดินตาม", type: "select", options: [["close", "ชิด (150)"], ["mid", "ใกล้ (250)"], ["far", "เว้น (380)"]] },
      { path: "sup.heal", label: "ฮีลเมื่อเพื่อน HP ≤", type: "pct", options: [[0.5, "50%"], [0.7, "70%"], [0.9, "90%"]] },
      { path: "sup.warp", label: "ตามเพื่อนข้ามแผนที่", type: "bool" },
      { path: "sup.pay", label: "จ่ายค่าวาร์ปตามเพื่อน", type: "bool", premium: true, hint: "เมื่อเพื่อนไกล 2 แมพขึ้นไป" },
    ],
  },

  // ---------------------------------------------------------------- ตาย / กลับ
  {
    tab: "death", id: "death", title: "ตายแล้วกลับ", premium: true,
    rows: [
      { path: "fall.on", label: "ตายแล้วกลับมาฟาร์มจุดเดิม", type: "bool" },
      { path: "fall.again", label: "ตายบ่อยจน AUTO หยุด: กลับมาฟาร์มเองหลัง", type: "select", options: [[0, "ไม่กลับ"], [15, "15 นาที"], [30, "30 นาที"], [60, "60 นาที"]] },
      { path: "low.on", label: "วาร์ปกลับแคมป์เมื่อ HP ต่ำ", type: "bool" },
      { path: "low.at", label: "วาร์ปเมื่อ HP ≤", type: "pct", options: [[0.1, "10%"], [0.15, "15%"], [0.2, "20%"], [0.25, "25%"], [0.3, "30%"], [0.4, "40%"]] },
    ],
  },

  // ---------------------------------------------------------------- ขาย / ซื้อ
  {
    tab: "sell", id: "sell", title: "วาร์ปไปขายของ", premium: true,
    note: "เดินไปลุงโกโก้ ขายของ เติมยา ฝากของ ซ่อม แล้วกลับจุดฟาร์ม",
    rows: [
      { path: "sell.on", label: "เปิดรอบขายอัตโนมัติ", type: "bool" },
      { path: "sell.at", label: "เริ่มกลับเมื่อของหนักถึง", type: "pct", min: 0.4, max: 0.9, step: 0.05, hint: "40–90% ของน้ำหนักกระเป๋า" },
      { path: "sell.slots", label: "กลับเมื่อช่องอุปกรณ์เหลือน้อยกว่า 5", type: "bool" },
      { path: "sell.atCamp", label: "ขายทุกครั้งที่กลับถึงแคมป์", type: "bool" },
      { path: "sell.buy", label: "ซื้อยาเพิ่มที่ลุงโกโก้", type: "bool" },
      { path: "sell.red", label: "ยาแดงให้ครบ (ขวด)", type: "number", min: 0, max: 300, step: 10 },
      { path: "sell.redSize", label: "ขนาดยาแดงที่ซื้อ", type: "select", options: SIZE_OPTS },
      { path: "sell.blue", label: "ยาฟ้าให้ครบ (ขวด)", type: "number", min: 0, max: 300, step: 10 },
      { path: "sell.blueSize", label: "ขนาดยาฟ้าที่ซื้อ", type: "select", options: SIZE_OPTS },
      { path: "sell.store", label: "ฝากวัตถุดิบที่เหลือเข้าคลังค่าย", type: "bool" },
      { path: "sell.fix", label: "แวะซ่อมของที่ป๋าหมูหริ่ง", type: "bool" },
      { path: "sell.fixAt", label: "กลับไปซ่อมเมื่อความทนเหลือ", type: "pct", options: [[0.1, "10%"], [0.2, "20%"], [0.3, "30%"], [0.5, "50%"]] },
    ],
  },

  // ---------------------------------------------------------------- ตัวกรองการขาย
  {
    tab: "filter", id: "gear", title: "เกราะที่ขายได้", premium: true,
    note: "เกรดไม่เกินที่เลือก · ของที่สวม/ล็อก/ผูก/ของหายากพิเศษไม่ถูกขาย",
    rows: GEAR_ROWS.map(([g, label]) => ({ path: "sell.gearBy." + g, label: "ขาย" + label + "ถึงเกรด", type: "gear", options: GEAR_OPTS })).concat([
      { path: "sell.noJob", label: "ขายชิ้นที่อาชีพนี้ใส่ไม่ได้", type: "bool", hint: "ทุกระดับ รวมตำนาน" },
      { path: "sell.lvBelow", label: "ขายชิ้นที่เลเวลใส่ต่ำกว่าเรา", type: "select", options: [[0, "ไม่ใช้"], [5, "5 เลเวล"], [10, "10 เลเวล"], [20, "20 เลเวล"], [30, "30 เลเวล"]] },
      { path: "sell.keepLuck", label: "เก็บชิ้นที่โชคท็อป", type: "bool", hint: "ไม่ขายแม้เกรดจะอยู่ในรายการ" },
    ]),
  },
  {
    tab: "filter", id: "rows", title: "ออปชันบนชิ้นของ", premium: true,
    note: "ชิ้นที่มีออปชันตั้งแต่ N แถวจะถูกเก็บ · 5 = ขายได้หมด",
    rows: GEAR_ROWS.map(([g, label]) => ({ path: "sell.rowsBy." + g, label: label, type: "select", options: g === "weapon" ? ROWS_OPTS.slice(1) : ROWS_OPTS })),
  },
  {
    tab: "filter", id: "mats", title: "วัตถุดิบ / หิน / รูน", premium: true,
    note: "วัตถุดิบรายชนิดตั้งในเกม · ตรงนี้ตั้งเส้นราคาและกลุ่มหิน/รูน/การ์ด",
    rows: [
      { path: "sell.matPrice", label: "ขายวัตถุดิบมอนที่ราคาต่ำกว่า", type: "select", options: [[0, "ไม่ขาย"], [5, "≤ 5"], [10, "≤ 10"], [20, "≤ 20"], [50, "≤ 50"], [100, "≤ 100"], [200, "≤ 200"], [500, "≤ 500"], [1000, "≤ 1000"]] },
      { path: "sell.xgrp.opt", label: "หินออฟ", type: "select", options: [["", "เก็บ"], ["sell", "ขาย"]] },
      { path: "sell.xgrp.polish", label: "หินขัดเกรด", type: "select", options: [["", "เก็บ"], ["sell", "ขาย"]] },
      { path: "sell.xgrp.rune", label: "รูน", type: "select", options: [["", "เก็บ"], ["sell", "ขาย"]] },
      { path: "sell.xgrp.card", label: "การ์ดวิชา", type: "select", options: [["", "เก็บ"], ["sell", "ขาย"]] },
    ],
  },

  // ---------------------------------------------------------------- ตัวกรองเก็บของ
  {
    tab: "loot", id: "loot", title: "ตัวกรองเก็บของ", premium: true,
    note: "ของที่ทิ้งบนพื้น · เซิร์ฟเวอร์ตัดสิน · รายการวัตถุดิบที่เก็บ/ไม่เก็บตั้งในเกม",
    rows: [
      { path: "loot.on", label: "เปิดตัวกรองเก็บของ", type: "bool" },
      { path: "loot.minPrice", label: "ไม่เก็บวัตถุดิบราคาต่ำกว่า", type: "select", options: [[0, "ไม่จำกัด"], [5, "≤ 5"], [10, "≤ 10"], [20, "≤ 20"], [50, "≤ 50"], [100, "≤ 100"], [200, "≤ 200"], [500, "≤ 500"], [1000, "≤ 1000"]] },
      { path: "loot.gear", label: "เก็บอุปกรณ์ตั้งแต่", type: "select", options: [["", "ทุกเกรด"], ["rare", "หายาก"], ["epic", "มหากาพย์"], ["legend", "ตำนาน"]] },
      { path: "loot.legendOnly", label: "เก็บเฉพาะของระดับตำนาน", type: "bool", hint: "วัตถุดิบมอนจะถูกทิ้งทั้งหมด (ยกเว้นที่ตั้งเก็บเสมอ)" },
    ],
  },

  // ---------------------------------------------------------------- สกิล
  {
    tab: "skill", id: "skill", title: "ลำดับและดีเลย์สกิล", premium: true,
    note: "0 = ให้ AUTO เลือกเอง · ดีเลย์คือเวลาขั้นต่ำก่อนกดสกิลเดิมซ้ำ",
    rows: [
      { path: "skillMode", label: "ลำดับการกดสกิล", type: "select", options: [["auto", "AUTO เลือกเอง"], ["mine", "ตามลำดับของฉัน"]] },
    ],
    dynamic: "skills",
  },

  // ---------------------------------------------------------------- จุดฟาร์ม / กันค้าง
  {
    tab: "spot", id: "spot", title: "จุดฟาร์ม", premium: true,
    note: "บันทึกจากตำแหน่งที่ตัวละครยืนอยู่ · ใช้กับรอบขาย/ตายแล้วกลับ/24-7",
    rows: [
      { path: "spot.go", label: "เปิด AUTO ที่อื่นแล้ววาร์ปไปจุดนี้เอง", type: "bool" },
    ],
    custom: "spot",
  },
  {
    tab: "spot", id: "stuck", title: "กันค้าง", premium: true,
    rows: [
      { path: "stuck.on", label: "ค้างนานแล้วแก้เอง", type: "bool", hint: "วาร์ปกลับแคมป์แล้วกลับจุดฟาร์ม" },
      { path: "stuck.min", label: "ไม่ได้อะไรเลยนานเกิน", type: "select", options: [[2, "2 นาที"], [3, "3 นาที"], [5, "5 นาที"], [10, "10 นาที"], [15, "15 นาที"]] },
    ],
  },

  // ---------------------------------------------------------------- ขั้นสูง
  {
    tab: "smart", id: "hunt", title: "ตีฉลาด", premium: true,
    rows: [
      { path: "hunt.pull", label: "ต้อนมอนมารวมกลุ่มก่อนตี", type: "bool", hint: "แล้วใช้สกิลวงกว้าง" },
      { path: "hunt.pack", label: "ต้อนครั้งละ", type: "select", options: [[3, "3 ตัว"], [4, "4 ตัว"], [6, "6 ตัว"], [8, "8 ตัว"], [10, "10 ตัว"]] },
      { path: "hunt.lead", label: "ตีหัวหน้า/ร่างหายากก่อน", type: "bool" },
    ],
  },
  {
    tab: "smart", id: "nonstop", title: "ฟาร์ม 24/7", premium: true,
    note: "เปิดทิ้งไว้ไม่หยุดง่าย · ทุกสวิตช์ปิดเป็นค่าเริ่มต้น",
    rows: [
      { path: "nonstop.lock", label: "ยึดวงล่าไว้ที่จุดฟาร์ม", type: "bool" },
      { path: "nonstop.empty", label: "วงล่าว่าง: ขยายวงแล้วย้ายช่อง", type: "bool" },
      { path: "nonstop.stuck", label: "กันค้างหลายขั้น", type: "bool", hint: "ค้างซ้ำไม่หยุด ลองวิธีถัดไป" },
      { path: "nonstop.death", label: "Death Breaker: ตัดวงจรตายซ้ำ", type: "bool" },
      { path: "nonstop.ready", label: "เตรียมตัวก่อนกลับจุดฟาร์ม", type: "bool" },
    ],
  },

  // ---------------------------------------------------------------- อาชีพเสริม (ของเกม)
  {
    tab: "life", id: "life", title: "AUTO อาชีพเสริม (ของเกม)", premium: true,
    note: "ระบบของเกมสำหรับเป้าเควส · จำกัดตามแพ็ก/เซิร์ฟเวอร์ · ไม่ใช่บอทใหม่",
    custom: "life",
    rows: [],
  },

  // ---------------------------------------------------------------- เวลา / ช่อง
  {
    tab: "time", id: "hop", title: "ย้ายแชนแนล", premium: true,
    rows: [
      { path: "hop.on", label: "ย้ายเองเมื่อมีคนแย่งมอน", type: "bool" },
      { path: "hop.n", label: "ย้ายเมื่อมีผู้เล่นอื่นตั้งแต่", type: "select", options: [[1, "1 คน"], [2, "2 คน"], [3, "3 คน"], [4, "4 คน"]] },
    ],
  },
  {
    tab: "time", id: "stop", title: "ตั้งเวลาเลิกฟาร์ม", premium: true,
    rows: [
      { path: "stop.on", label: "ตั้งเวลาเลิกฟาร์ม", type: "bool" },
      { path: "stop.mode", label: "เลิกเมื่อ", type: "select", options: [["after", "ฟาร์มครบ"], ["at", "ถึงเวลา"]] },
      { path: "stop.hours", label: "ฟาร์มนาน", type: "select", options: [[0.5, "0.5 ชม."], [1, "1 ชม."], [1.5, "1.5 ชม."], [2, "2 ชม."], [3, "3 ชม."], [4, "4 ชม."], [6, "6 ชม."], [8, "8 ชม."], [12, "12 ชม."]] },
      { path: "stop.at", label: "เลิกตอน", type: "time", hint: "ทีละ 15 นาที" },
      { path: "stop.end", label: "พอครบเวลา", type: "select", options: [["camp", "กลับแคมป์"], ["here", "หยุดตรงนั้น"]] },
    ],
  },
];
