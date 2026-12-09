/*
 * NCAutoSpec — the AUTO settings form as data. A plain browser script (no imports,
 * no build step) loaded with a <script> tag before the panel. It sets exactly:
 *
 *   window.NCAutoSpec = [
 *     {
 *       id: string,
 *       title: string,
 *       premium: boolean,               // the whole section needs AUTO Premium
 *       note?: string,
 *       rows: [
 *         {
 *           path: string,              // dotted path of the nc:slot/autocfg patch
 *           label: string,             // short Thai
 *           type: "bool" | "select" | "number" | "time" | "gear",
 *           options?: [[value, label], ...],   // select / gear
 *           optionsFrom?: "party",             // select: append live party members from values.party
 *           min?: number, max?: number, step?: number,  // number
 *           hint?: string,
 *           premium?: boolean          // only this row needs AUTO Premium
 *         }
 *       ]
 *     }
 *   ]
 *
 * paths are relative to the hero's autoSet (the keys the app already writes):
 *   farm.*                      NC.Auto.set's own keys
 *   mode, supFight, supLock     bare NC.Auto.set keys
 *   sup.*                       dist / heal / warp / pay
 *   stop.*, hop.*, low.*, fall.*, tix.*   NC.AutoPremium.cfg()
 *   sell.*                      NC.AutoPremium.cfg().sell
 *   sell.gearBy.<group>         the 8 gear groups
 *
 * units
 *   farm.hpPot, farm.spPot   fraction 0..1, step 0.05   (shown as 0-100%)
 *   farm.radius              pixels, 200..2000, step 100
 *   farm.range               "map" | "near"
 *   farm.lootWhen            "fight" | "near"
 *   sell.at                  fraction of the carry weight, 0.40..0.90, step 0.05
 *   sell.fixAt               fraction of durability, 0.10 / 0.20 / 0.30 / 0.50
 *   sell.red, sell.blue      bottles, 0..300, step 10
 *   sell.matPrice            base price per piece, 0|5|...|1000 (0 = never)
 *   low.at                   fraction of HP, 0.10..0.40
 *   sup.heal                 fraction of a friend's HP, 0.50 / 0.70 / 0.90
 *   sup.dist                 "close" 150 / "mid" 250 / "far" 380 px
 *   stop.at                  minutes of the day, 0..1425, step 15 (HH:MM)
 *   stop.hours               hours of AUTO before the stop
 *   fall.again               minutes after a fall stop, 0 = never
 *
 * premium: true means the row/section does nothing without the AUTO Premium pack.
 */
"use strict";

window.NCAutoSpec = [
  {
    id: "farm",
    title: "ฟาร์ม",
    premium: false,
    rows: [
      { path: "farm.boss", label: "ตีบอสด้วย", type: "bool" },
      { path: "farm.loot", label: "เดินเก็บของดรอป", type: "bool" },
      { path: "farm.rest", label: "นั่งพักเมื่อ HP/SP ต่ำ", type: "bool", hint: "เมื่อยาหมดและไม่มีมอนใกล้" },
      { path: "farm.flee", label: "ถอยเมื่อเลือดน้อย", type: "bool", hint: "ถอยออกจากฝูงเมื่อยังดื่มยาไม่ได้" },
      { path: "farm.retaliate", label: "ตีสวนมอนที่รุม", type: "bool", hint: "มอนที่ไม่ได้เลือกแต่เข้ามาตีเรา" },
      { path: "farm.share", label: "ไม่แย่งมอนคนอื่น", type: "bool" },
      { path: "farm.group", label: "เกาะกลุ่มปาร์ตี้", type: "bool", hint: "เมื่อหัวหน้าตี้ตั้งกติกาเกาะกลุ่ม" },
      { path: "farm.skills", label: "ใช้สกิล", type: "bool" },
      { path: "farm.skillOnly", label: "ใช้สกิลอย่างเดียว", type: "bool", hint: "ไม่ตีธรรมดา · กิน SP และยาฟ้ามากขึ้น" },
      {
        path: "farm.range", label: "ระยะล่า", type: "select",
        options: [["map", "ทั้งแมพ"], ["near", "รอบตัว"]]
      },
      { path: "farm.radius", label: "รัศมีรอบตัว (px)", type: "number", min: 200, max: 2000, step: 100, hint: "ใช้เมื่อเลือก 'รอบตัว'" },
      {
        path: "farm.lootWhen", label: "เก็บของเมื่อ", type: "select",
        options: [["fight", "จบรอบตี"], ["near", "เห็นปุ๊บเก็บ"]]
      }
    ]
  },
  {
    id: "pot",
    title: "ยา",
    premium: false,
    rows: [
      { path: "farm.hpPot", label: "ดื่มยาแดงเมื่อ HP ≤", type: "number", min: 0, max: 1, step: 0.05, hint: "0 = ไม่ใช้ยา" },
      { path: "farm.spPot", label: "ดื่มยาฟ้าเมื่อ SP ≤", type: "number", min: 0, max: 1, step: 0.05, hint: "0 = ไม่ใช้ยา" }
    ]
  },
  {
    id: "death",
    title: "ตาย/ตั๋ว",
    premium: false,
    note: "ตั๋วคูณถูกต่อให้เองเมื่อใบเดิมหมด",
    rows: [
      { path: "farm.rise", label: "ล้มแล้วใช้ใบเกิดที่เดิม", type: "bool" },
      {
        path: "fall.again", label: "กลับมาฟาร์มเองใน", type: "select", premium: true,
        options: [[0, "ไม่กลับ"], [15, "15 นาที"], [30, "30 นาที"], [60, "60 นาที"]],
        hint: "หลัง AUTO หยุดเพราะตายบ่อย"
      },
      { path: "tix.exp", label: "ต่อใบคูณ EXP", type: "bool", premium: true },
      { path: "tix.job", label: "ต่อใบคูณ Job", type: "bool", premium: true },
      { path: "tix.drop", label: "ต่อใบคูณ Drop", type: "bool", premium: true }
    ]
  },
  {
    id: "comfort",
    title: "หยุด/ย้ายช่อง",
    premium: true,
    rows: [
      { path: "stop.on", label: "หยุด AUTO ตามเวลา", type: "bool" },
      {
        path: "stop.mode", label: "หยุดแบบ", type: "select",
        options: [["after", "หลังฟาร์ม (ชั่วโมง)"], ["at", "ถึงเวลานาฬิกา"]]
      },
      {
        path: "stop.hours", label: "ชั่วโมงฟาร์ม", type: "select",
        options: [[0.5, "0.5 ชม."], [1, "1 ชม."], [1.5, "1.5 ชม."], [2, "2 ชม."], [3, "3 ชม."], [4, "4 ชม."], [6, "6 ชม."], [8, "8 ชม."], [12, "12 ชม."]],
        hint: "ใช้กับแบบหลังฟาร์ม"
      },
      { path: "stop.at", label: "เวลาหยุด", type: "time", hint: "ใช้กับแบบถึงเวลา · ทีละ 15 นาที" },
      {
        path: "stop.end", label: "หยุดแล้ว", type: "select",
        options: [["camp", "กลับแคมป์"], ["here", "อยู่ที่เดิม"]]
      },
      { path: "hop.on", label: "ย้ายช่องเมื่อคนเยอะ", type: "bool" },
      {
        path: "hop.n", label: "คนต่อช่อง", type: "select",
        options: [[1, "1 คน"], [2, "2 คน"], [3, "3 คน"], [4, "4 คน"]],
        hint: "ย้ายเมื่อคนรอบจุดฟาร์มถึงจำนวนนี้"
      },
      { path: "low.on", label: "วาร์ปกลับแคมป์เมื่อ HP ต่ำ", type: "bool" },
      {
        path: "low.at", label: "เกณฑ์วาร์ป", type: "select",
        options: [[0.1, "10%"], [0.15, "15%"], [0.2, "20%"], [0.25, "25%"], [0.3, "30%"], [0.4, "40%"]],
        hint: "HP ต่ำกว่าหรือเท่ากับ"
      }
    ]
  },
  {
    id: "support",
    title: "ซัพพอร์ต",
    premium: false,
    note: "ใช้กับอาชีพสายซัพพอร์ต",
    rows: [
      {
        path: "mode", label: "โหมดออโต้", type: "select",
        options: [["farm", "ฟาร์ม"], ["support", "ซัพพอร์ต"]]
      },
      { path: "supFight", label: "ซัพแล้วช่วยตี", type: "bool", hint: "ว่างจากฮีล/บัฟแล้วช่วยตีมอนรอบเพื่อน" },
      {
        path: "supLock", label: "ล็อกเพื่อนที่ตาม", type: "select", optionsFrom: "party",
        options: [["", "อัตโนมัติ (หัวตี้/ใกล้สุด)"]],
        hint: "คลิกที่ตัวเพื่อนในเกมแล้วเลือก 'ตามซัพคนนี้'"
      },
      {
        path: "sup.dist", label: "ระยะเดินตาม", type: "select",
        options: [["close", "ชิด (150)"], ["mid", "ใกล้ (250)"], ["far", "เว้น (380)"]]
      },
      {
        path: "sup.heal", label: "ฮีลเมื่อเพื่อน HP ≤", type: "select",
        options: [[0.5, "50%"], [0.7, "70%"], [0.9, "90%"]]
      },
      { path: "sup.warp", label: "ตามเพื่อนข้ามแผนที่", type: "bool", hint: "เดินตามเพื่อนที่วาร์ปไปแมพอื่น" },
      { path: "sup.pay", label: "จ่ายค่าวาร์ปตามเพื่อน", type: "bool", premium: true, hint: "วาร์ปตามเมื่อเพื่อนไกล 2 แมพขึ้นไป · จ่ายค่าวาร์ปปกติ" }
    ]
  },
  {
    id: "sell",
    title: "ขายของ/ซื้อ",
    premium: true,
    note: "รอบขายเดินไปขายของ เติมยา ซ่อม แล้วกลับจุดฟาร์ม",
    rows: [
      { path: "sell.on", label: "รอบขายอัตโนมัติ", type: "bool" },
      { path: "sell.at", label: "เริ่มขายเมื่อของหนักถึง", type: "number", min: 0.4, max: 0.9, step: 0.05, hint: "40-90% ของน้ำหนักกระเป๋า" },
      { path: "sell.atCamp", label: "ขายทุกครั้งที่กลับแคมป์", type: "bool" },
      { path: "sell.fix", label: "ซ่อมของในรอบขาย", type: "bool" },
      {
        path: "sell.fixAt", label: "ซ่อมเมื่อความทนเหลือ", type: "select",
        options: [[0.1, "10%"], [0.2, "20%"], [0.3, "30%"], [0.5, "50%"]],
        hint: "ต่ำกว่าหรือเท่ากับ"
      },
      { path: "sell.keepLuck", label: "เก็บของ luck ท็อป", type: "bool", hint: "ไอเท็มที่ทอย luck ได้ท็อปจะไม่ถูกขาย" },
      { path: "sell.matAuto", label: "ขายมัตถุดิบราคาถูก", type: "bool", hint: "ขายวัตถุดิบทั่วไปที่ราคาต่ำกว่าเส้น · ถ้าตั้งราคามัตด้านล่าง เกมจะปิดตัวนี้เอง" },
      {
        path: "sell.matPrice", label: "ขายมัตถุดิบที่ราคา", type: "select",
        options: [[0, "ไม่ขาย"], [5, "≤ 5"], [10, "≤ 10"], [20, "≤ 20"], [50, "≤ 50"], [100, "≤ 100"], [200, "≤ 200"], [500, "≤ 500"], [1000, "≤ 1000"]]
      },
      { path: "sell.buy", label: "ซื้อยาเติมระหว่างขาย", type: "bool" },
      { path: "sell.red", label: "ยาแดงให้ครบ (ขวด)", type: "number", min: 0, max: 300, step: 10, hint: "จำนวนขวดที่ซื้อเติม" },
      {
        path: "sell.redSize", label: "ขนาดยาแดง", type: "select",
        options: [["auto", "อัตโนมัติ (ตามเลเวล)"], ["s", "เล็ก"], ["m", "กลาง"], ["l", "ใหญ่"]]
      },
      { path: "sell.blue", label: "ยาฟ้าให้ครบ (ขวด)", type: "number", min: 0, max: 300, step: 10, hint: "จำนวนขวดที่ซื้อเติม" },
      {
        path: "sell.blueSize", label: "ขนาดยาฟ้า", type: "select",
        options: [["auto", "อัตโนมัติ (ตามเลเวล)"], ["s", "เล็ก"], ["m", "กลาง"], ["l", "ใหญ่"]]
      },
      {
        path: "sell.gearBy.weapon", label: "ขายอาวุธถึงเกรด", type: "gear",
        options: [["", "ไม่ขาย"], ["common", "ธรรมดา"], ["rare", "หายาก"], ["epic", "มหากาพย์"]],
        hint: "ขายเฉพาะชิ้นที่ไม่ได้สวม · เกรดไม่เกินที่เลือก · เกรดตำนานไม่ขาย"
      },
      {
        path: "sell.gearBy.hat", label: "ขายหมวกถึงเกรด", type: "gear",
        options: [["", "ไม่ขาย"], ["common", "ธรรมดา"], ["rare", "หายาก"], ["epic", "มหากาพย์"]]
      },
      {
        path: "sell.gearBy.top", label: "ขายเสื้อถึงเกรด", type: "gear",
        options: [["", "ไม่ขาย"], ["common", "ธรรมดา"], ["rare", "หายาก"], ["epic", "มหากาพย์"]],
        hint: "รวมชุดยาว"
      },
      {
        path: "sell.gearBy.pants", label: "ขายกางเกงถึงเกรด", type: "gear",
        options: [["", "ไม่ขาย"], ["common", "ธรรมดา"], ["rare", "หายาก"], ["epic", "มหากาพย์"]],
        hint: "รวมรองเท้า"
      },
      {
        path: "sell.gearBy.cape", label: "ขายผ้าคลุมถึงเกรด", type: "gear",
        options: [["", "ไม่ขาย"], ["common", "ธรรมดา"], ["rare", "หายาก"], ["epic", "มหากาพย์"]]
      },
      {
        path: "sell.gearBy.shield", label: "ขายโล่ถึงเกรด", type: "gear",
        options: [["", "ไม่ขาย"], ["common", "ธรรมดา"], ["rare", "หายาก"], ["epic", "มหากาพย์"]]
      },
      {
        path: "sell.gearBy.acc", label: "ขายเครื่องประดับถึงเกรด", type: "gear",
        options: [["", "ไม่ขาย"], ["common", "ธรรมดา"], ["rare", "หายาก"], ["epic", "มหากาพย์"]]
      },
      {
        path: "sell.gearBy.glasses", label: "ขายแว่นถึงเกรด", type: "gear",
        options: [["", "ไม่ขาย"], ["common", "ธรรมดา"], ["rare", "หายาก"], ["epic", "มหากาพย์"]]
      }
    ]
  }
];
