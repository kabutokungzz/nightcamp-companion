/* AUTO settings panel: turns src/manager/auto-spec.js into HTML and reads the
   controls back as an `nc:slot/autocfg` patch.

   Loaded as a plain <script> after auto-spec.js, before manager.js. Exposes only
   window.NCAutoPanel = { render(spec, values), read(root) }. No IPC, no state:
   render is a pure string builder and read is a pure DOM reader.

   Units
   - bool            checkbox, checked from values.
   - time            <input type="time">; stored minutes (0..1425) <-> HH:MM.
   - pct (percent)   select (or number when there are no options); stored 0..1,
                     shown 0..100. The control carries data-unit="pct".
   - select / gear   value strings (or numbers when every option is numeric).
                     optionsFrom:"party" appends values.party members from the spec's
                     own options, so a locked friend reads by name.
   - number          <input type="number"> with min/max/step from the spec. */
(function () {
  "use strict";

  var PCT_PATHS = {
    "farm.hpPot": true,
    "farm.spPot": true,
    "low.at": true,
    "sup.heal": true,
    "sell.at": true,
    "sell.fixAt": true
  };
  var BOOL_TYPES = { bool: true, boolean: true, check: true, checkbox: true, toggle: true };
  var SELECT_TYPES = { select: true, gear: true, pct: true, percent: true, choice: true, enum: true };
  var TIME_MAX = 1425;

  function esc(value) {
    return String(value === null || value === undefined ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // Number() that treats "" / null / junk as "no value" instead of 0.
  function num(value) {
    if (value === "" || value === null || value === undefined) return null;
    var n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }

  // stored minutes -> "HH:MM" for <input type="time">
  function hhmm(value) {
    var n = num(value);
    var m = n === null ? 0 : Math.max(0, Math.min(TIME_MAX, Math.round(n)));
    return pad2(Math.floor(m / 60)) + ":" + pad2(m % 60);
  }

  // 0..1 fraction -> 0..100 shown value (values already in percent stay as-is)
  function pctDisp(value) {
    var n = num(value);
    if (n === null) return null;
    return n <= 1 ? Math.round(n * 100) : Math.round(n);
  }

  function pctScale(value) {
    var n = num(value);
    if (n === null) return null;
    return n <= 1 ? Math.round(n * 100000) / 1000 : n;
  }

  function getPath(obj, path) {
    if (!obj || typeof obj !== "object" || typeof path !== "string") return undefined;
    var parts = path.split(".");
    var cur = obj;
    for (var i = 0; i < parts.length; i++) {
      if (!cur || typeof cur !== "object") return undefined;
      cur = cur[parts[i]];
    }
    return cur;
  }

  function controlId(path) {
    return "afp-" + String(path).replace(/\./g, "-").replace(/[^A-Za-z0-9_-]/g, "-");
  }

  function isPct(row) {
    if (!row) return false;
    if (PCT_PATHS[row.path]) return true;
    var unit = String(row.unit || "").toLowerCase();
    if (unit === "pct" || unit === "percent") return true;
    var type = String(row.type || "").toLowerCase();
    return type === "pct" || type === "percent";
  }

  // Accepts [v, label], [{value,label} | {v,t}], ["v1","v2"], {v:label} maps.
  function normOptions(raw) {
    var out = [];
    if (!raw) return out;
    if (Array.isArray(raw)) {
      for (var i = 0; i < raw.length; i++) {
        var o = raw[i];
        var v;
        var t;
        if (Array.isArray(o)) {
          v = o[0];
          t = o.length > 1 ? o[1] : null;
        } else if (o && typeof o === "object") {
          v = o.value !== undefined ? o.value : o.v !== undefined ? o.v : o.key;
          t = o.label !== undefined ? o.label : o.t !== undefined ? o.t : null;
        } else {
          v = o;
          t = null;
        }
        if (v === undefined || v === null) continue;
        out.push({ v: v, t: t === undefined || t === null ? null : t });
      }
    } else if (typeof raw === "object") {
      var keys = Object.keys(raw);
      for (var k = 0; k < keys.length; k++) out.push({ v: keys[k], t: raw[keys[k]] });
    }
    return out;
  }

  function numAttrs(row, pct) {
    var out = "";
    var keys = ["min", "max", "step"];
    for (var i = 0; i < keys.length; i++) {
      var n = pct ? pctScale(row[keys[i]]) : num(row[keys[i]]);
      if (n === null) continue;
      out += " " + keys[i] + '="' + esc(n) + '"';
    }
    return out;
  }

  function selectHTML(path, id, current, pct, options) {
    var numeric = !pct && options.length > 0;
    var curShown = pct ? pctDisp(current) : current;
    var matched = false;
    var body = "";

    for (var i = 0; i < options.length; i++) {
      var o = options[i];
      var val = pct ? pctDisp(o.v) : o.v;
      if (val === null) continue;
      if (!pct && (o.v === "" || num(o.v) === null)) numeric = false;
      var on = pct
        ? curShown !== null && String(val) === String(curShown)
        : String(o.v) === String(current);
      if (on) matched = true;
      var shownLabel = o.t === null ? val : o.t;
      body += '<option value="' + esc(val) + '"' + (on ? " selected" : "") + ">" + esc(shownLabel) + "</option>";
    }

    // Keep an unknown current value instead of silently snapping to the first option.
    if (!matched && curShown !== null && curShown !== undefined && (pct || String(curShown) !== "")) {
      var extraLabel = pct ? curShown + "%" : curShown;
      body += '<option value="' + esc(curShown) + '" selected>' + esc(extraLabel) + "</option>";
    }

    return '<select class="sel" id="' + esc(id) + '" data-path="' + esc(path) + '"' +
      (pct ? ' data-unit="pct"' : "") + (numeric ? ' data-num="1"' : "") + ">" + body + "</select>";
  }

  function rowHTML(row, values) {
    if (!row || typeof row.path !== "string" || !row.path) return "";
    var path = row.path;
    var type = String(row.type || "").toLowerCase();
    var pct = isPct(row);
    var current = getPath(values, path);
    var id = controlId(path);
    var label = esc(row.label === undefined || row.label === null ? path : row.label);
    var rowClass = "auto-row" + (row.premium ? " premium" : "");
    var tag = row.premium ? '<span class="auto-tag prem">Premium</span>' : "";
    var hint = row.hint ? '<div class="auto-hint">' + esc(row.hint) + "</div>" : "";
    var open = '<div class="' + rowClass + '"><label class="auto-lbl" for="' + esc(id) + '">' + label +
      '</label><div class="auto-ctl">' + tag;
    var close = "</div></div>" + hint;
    var control;

    if (BOOL_TYPES[type]) {
      control = '<input type="checkbox" id="' + esc(id) + '" data-path="' + esc(path) + '"' +
        (current ? " checked" : "") + ">";
      return open + control + close;
    }

    if (type === "time") {
      control = '<input type="time" id="' + esc(id) + '" data-path="' + esc(path) + '" data-kind="time" value="' +
        esc(hhmm(current)) + '">';
      return open + control + close;
    }

    if (type === "text" || type === "string" || type === "search") {
      control = '<input type="text" id="' + esc(id) + '" data-path="' + esc(path) + '" value="' +
        esc(current === undefined || current === null ? "" : current) + '">';
      return open + control + close;
    }

    var options = normOptions(row.options);
    // optionsFrom:"party" — append the live party list (values.party) after the
    // spec's own options, so a locked friend shows their name, not the raw key.
    if (String(row.optionsFrom || "").toLowerCase() === "party") {
      var members = values && Array.isArray(values.party) ? values.party : [];
      for (var m = 0; m < members.length; m++) {
        var mem = members[m];
        if (!mem || mem.key === undefined || mem.key === null || mem.key === "") continue;
        var name = mem.name === undefined || mem.name === null || mem.name === "" ? mem.key : mem.name;
        options.push({ v: mem.key, t: name + (mem.leader ? " (หัวหน้า)" : "") });
      }
    }
    var selectLike = SELECT_TYPES[type] || (type !== "number" && options.length > 0);

    if (selectLike && (options.length > 0 || type === "select" || type === "gear" || pct)) {
      control = selectHTML(path, id, current, pct, options);
      return open + control + close;
    }

    var n = num(current);
    var shown = n === null ? "" : pct ? pctDisp(n) : n;
    control = '<input type="number" id="' + esc(id) + '" data-path="' + esc(path) + '"' + (pct ? ' data-unit="pct"' : "") +
      numAttrs(row, pct) + (shown === "" ? "" : ' value="' + esc(shown) + '"') + ">";
    return open + control + close;
  }

  function sectionHTML(section, values) {
    if (!section || typeof section !== "object") return "";
    var id = section.id === undefined || section.id === null ? "" : String(section.id);
    var rows = Array.isArray(section.rows) ? section.rows.slice() : [];
    var body = "";
    if (section.custom === "life") body += lifeHTML(values);
    if (section.custom === "spot") body += spotHTML(values);
    if (section.dynamic === "skills") {
      var dyn = skillRows(values);
      if (dyn.length) rows = rows.concat(dyn);
      else body += '<div class="auto-hint">ยังอ่านสกิลของตัวละครไม่ได้ — ต้องอยู่ในเกม</div>';
    }
    for (var i = 0; i < rows.length; i++) body += rowHTML(rows[i], values);

    return '<section class="auto-sec' + (section.premium ? " premium" : "") + '" data-sec="' + esc(id) + '">' +
      '<div class="auto-head"><span class="auto-title">' +
      esc(section.title === undefined || section.title === null ? id : section.title) + "</span>" +
      (section.premium ? '<span class="auto-tag prem">Premium</span>' : "") + "</div>" +
      (section.note ? '<div class="auto-note">' + esc(section.note) + "</div>" : "") +
      body + "</section>";
  }

  // one delay row per skill the hero has on the bar (the game keys skillGap by skill id)
  function skillRows(values) {
    var skills = values && Array.isArray(values.skills) ? values.skills : [];
    var out = [];
    var seen = {};
    for (var i = 0; i < skills.length; i++) {
      var s = skills[i];
      if (!s) continue;
      var id = s.id === undefined || s.id === null ? "" : String(s.id);
      if (!id || !/^[A-Za-z0-9_]+$/.test(id) || seen[id]) continue;
      seen[id] = true;
      out.push({
        path: "skillGap." + id,
        label: s.name ? String(s.name) : id,
        type: "number", min: 0, max: 60, step: 0.5,
        hint: "วินาที · 0 = อัตโนมัติ"
      });
    }
    return out;
  }

  function lifeHTML(values) {
    var life = values && values.life;
    if (!life) return '<div class="auto-hint">ต้องอยู่ในเกมจึงอ่านสถานะอาชีพเสริมได้</div>';
    var q = life.quest || null;
    var running = !!(q && q.life);
    var status = running
      ? "กำลังทำ: " + esc((q.life.skillName ? q.life.skillName + " · " : "") + (q.life.name || "")) +
        (q.life.n > 0 ? " · " + esc(q.life.got) + "/" + esc(q.life.n) : (q.life.got ? " · " + esc(q.life.got) : ""))
      : (q && q.on ? "AUTO เควสกำลังทำงาน" : "ปิดอยู่");
    var skills = Array.isArray(life.skills) ? life.skills : [];
    var lv = skills.length
      ? skills.map(function (s) { return '<span class="chip">' + esc(s.name) + " Lv " + esc(s.lv) + "</span>"; }).join("")
      : '<span class="auto-hint">ยังอ่านเลเวลไม่ได้</span>';
    var note = q && q.note ? '<div class="auto-hint">' + esc(q.note) + "</div>" : "";
    return '<div class="auto-spot" data-f="life-info">' + status + "</div>" + note +
      '<div class="auto-actions">' +
      '<button type="button" class="btn tiny" data-auto-act="life-open">เปิดหน้าอาชีพเสริม (H)</button>' +
      '<button type="button" class="btn tiny ghost" data-auto-act="life-stop"' + (q && q.on ? "" : " disabled") + ">หยุด AUTO อาชีพเสริม</button>" +
      "</div>" +
      '<div class="auto-actions" style="margin-top:6px">' + lv + "</div>";
  }

  function spotHTML(values) {    var sp = values && values.spot && typeof values.spot === "object" ? values.spot : {};
    var has = !!(values && values.hasPack);
    var name = sp.name || sp.map || "";
    var info = sp.map
      ? esc(name) + " · x " + esc(sp.x) + ", y " + esc(sp.y)
      : "ยังไม่ได้บันทึกจุดฟาร์ม";
    var off = has ? "" : " disabled";
    return '<div class="auto-spot" data-f="spot-info">' + info + "</div>" +
      '<div class="auto-actions">' +
      '<button type="button" class="btn tiny" data-auto-act="spot-save"' + off + ">บันทึกจุดนี้</button>" +
      '<button type="button" class="btn tiny ghost" data-auto-act="spot-clear"' + off + ">ลบจุด</button>" +
      '<button type="button" class="btn tiny ghost" data-auto-act="spot-go"' + off + ">ไปจุดฟาร์มเลย</button>" +
      "</div>" +
      (has ? "" : '<div class="auto-hint">ต้องมี AUTO Premium จึงจะใช้จุดฟาร์มได้</div>');
  }

  function render(spec, values) {
    var list = Array.isArray(spec) ? spec : [];
    var v = values && typeof values === "object" ? values : {};
    var tabs = Array.isArray(window.NCAutoTabs) ? window.NCAutoTabs : [];
    if (!tabs.length) {
      var flat = "";
      for (var f = 0; f < list.length; f++) flat += sectionHTML(list[f], v);
      return flat;
    }
    var first = tabs[0] && tabs[0].id !== undefined ? String(tabs[0].id) : "";
    var rail = '<nav class="auto-tabs" role="tablist">';
    var panes = "";
    for (var t = 0; t < tabs.length; t++) {
      var tab = tabs[t] || {};
      var tid = tab.id === undefined || tab.id === null ? "" : String(tab.id);
      rail += '<button type="button" class="auto-tab' + (t === 0 ? " on" : "") + '" data-tab-btn="' + esc(tid) +
        '" role="tab" title="' + esc(tab.note || tab.title || tid) + '">' + esc(tab.title || tid) + "</button>";
      var body = "";
      for (var i = 0; i < list.length; i++) {
        var sec = list[i];
        var st = sec && sec.tab !== undefined && sec.tab !== null ? String(sec.tab) : first;
        if (st !== tid) continue;
        body += sectionHTML(sec, v);
      }
      panes += '<div class="auto-pane" data-tab="' + esc(tid) + '"' + (t === 0 ? "" : " hidden") + ">" +
        (body || '<p class="hint">ไม่มีค่าที่ใช้ได้</p>') + "</div>";
    }
    rail += "</nav>";
    return '<div class="auto-tabwrap">' + rail + '<div class="auto-panes">' + panes + "</div></div>";
  }

  // one delegated listener per rendered panel: the rail switches the visible pane
  function bind(root) {
    if (!root || typeof root.addEventListener !== "function" || root.__autoTabsBound) return;
    root.__autoTabsBound = true;
    root.addEventListener("click", function (e) {
      var btn = e.target && e.target.closest ? e.target.closest("[data-tab-btn]") : null;
      if (!btn) return;
      var id = btn.getAttribute("data-tab-btn");
      var tabs = root.querySelectorAll("[data-tab-btn]");
      for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle("on", tabs[i] === btn);
      var panes = root.querySelectorAll("[data-tab]");
      for (var j = 0; j < panes.length; j++) panes[j].hidden = panes[j].getAttribute("data-tab") !== id;
    });
  }

  function controlValue(el) {
    var tag = el.tagName ? String(el.tagName).toUpperCase() : "";
    var type = String(el.type || "").toLowerCase();
    var attr = typeof el.getAttribute === "function" ? el.getAttribute.bind(el) : function () { return null; };

    if (tag === "INPUT" && type === "checkbox") return !!el.checked;

    if (tag === "INPUT" && (type === "time" || attr("data-kind") === "time")) {
      var raw = String(el.value === null || el.value === undefined ? "" : el.value);
      if (!raw) return undefined;
      var bits = raw.split(":");
      var h = num(bits[0]);
      var m = num(bits[1]);
      if (h === null || m === null) return undefined;
      return Math.max(0, Math.min(TIME_MAX, Math.round(h) * 60 + Math.round(m)));
    }

    if (attr("data-unit") === "pct") {
      var p = num(el.value);
      return p === null ? undefined : p / 100;
    }

    if (tag === "SELECT") {
      if (attr("data-num") === "1") {
        var s = num(el.value);
        return s === null ? undefined : s;
      }
      return String(el.value === null || el.value === undefined ? "" : el.value);
    }

    if (tag === "INPUT" && (type === "number" || type === "range")) {
      var n = num(el.value);
      return n === null ? undefined : n;
    }

    if (tag === "INPUT") {
      return String(el.value === null || el.value === undefined ? "" : el.value);
    }

    return undefined;
  }

  function isBadSegment(seg) {
    return !seg || seg === "__proto__" || seg === "prototype" || seg === "constructor";
  }

  function assign(patch, path, value) {
    var parts = String(path).split(".");
    if (!parts.length || parts.length > 6) return;
    for (var i = 0; i < parts.length; i++) {
      if (isBadSegment(parts[i])) return;
    }
    var cur = patch;
    for (var j = 0; j < parts.length - 1; j++) {
      var key = parts[j];
      var next = cur[key];
      if (!next || typeof next !== "object" || Array.isArray(next)) {
        next = {};
        cur[key] = next;
      }
      cur = next;
    }
    cur[parts[parts.length - 1]] = value;
  }

  // Reads the rendered panel and returns the nc:slot/autocfg patch shape:
  // { farm: { boss: true }, stop: { at: 360 }, sell: { gearBy: { weapon: "common" } } }
  function read(root) {
    var patch = {};
    if (!root || typeof root.querySelectorAll !== "function") return patch;
    var nodes = root.querySelectorAll("[data-path]");
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var path = el && typeof el.getAttribute === "function" ? el.getAttribute("data-path") : null;
      if (!path) continue;
      var value = controlValue(el);
      if (value === undefined) continue;
      assign(patch, path, value);
    }
    return patch;
  }

  window.NCAutoPanel = {
    render: render,
    read: read,
    bind: bind
  };
})();
