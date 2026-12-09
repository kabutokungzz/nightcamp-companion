"use strict";

// Auto-login through the game own form. The password is decrypted here (DPAPI) for one
// fill, never logged, and never sent anywhere but the game own submit.
const { safeStorage } = require("./electron");
const { slots, creds } = require("./store");
const { log } = require("./log");
const { snapshot, broadcast } = require("./snapshot");
const { withTimeout } = require("./util");

// The password is decrypted in this process (DPAPI) for one fill and never logged. The flow is
// the lobby's own (work/nc/cas a3d02b3807d2.js): .cs-login — or .cs-mail-login in a testers'
// key door — opens .cs-loginbox > form.cs-form, .cs-user/.cs-pass are the fields and .cs-ok
// submits through the page's onsubmit (submit() -> O.loginUsername). Nothing is bypassed: a bot
// check is reported, a legal tick is never made on the player's behalf, the key door is not fed.
const AUTOLOGIN_CHECK_JS = `(() => {
  const q = (s) => document.querySelector(s);
  const shown = (el) => !!el && el.getClientRects().length > 0;
  const box = q(".cs-loginbox");
  const err = q(".cs-loginbox .cs-form .cs-err");
  return {
    form: shown(box),
    err: shown(err) ? String(err.textContent || "").trim().length : 0,
    captcha: shown(q(".ncc-root"))
  };
})()`;

function autoLoginScript(user, pass) {
  const U = JSON.stringify(String(user || ""));
  const P = JSON.stringify(String(pass || ""));
  return `(() => {
    const q = (s) => document.querySelector(s);
    const shown = (el) => !!el && el.getClientRects().length > 0;
    const txt = (el) => el ? String(el.textContent || "").replace(/\\s+/g, " ").trim() : "";
    const root = q(".cs-root");
    const game = window.NC && window.NC.game;
    // in the world the char-select root is gone and the game has a player; the intro overlay
    // can still be "shown" there (it keeps class out), so it is not part of this test
    const inGame = !shown(root) && !!(game && game.player);
    const acct = q(".cs-acct"), name = q(".cs-acct .cs-acct-name");
    const acctText = acct && !acct.hidden && shown(acct) ? txt(name) : "";
    const signedOut = /ยังไม่ได้เข้าสู่ระบบ|Not signed in/.test(acctText);
    const loginBtn = q(".cs-login");
    const keyDoor = shown(q(".cs-keybox")) || !!(root && root.classList.contains("keyed"));
    if (inGame || (!!acctText && !signedOut && !shown(loginBtn) && !keyDoor)) return { ok: false, why: "already" };
    // a real bot challenge only; the reCAPTCHA badge is on every page once the game loads its
    // script, so it is not a reason to refuse. Never touched either way.
    const captcha = !!q('iframe[src*="recaptcha/api2/bframe"]') ||
      !!q('iframe[src*="hcaptcha"][title*="challenge"]') ||
      !!q('iframe[src*="challenges.cloudflare.com"][title*="challenge"]') ||
      shown(q(".ncc-root"));
    if (captcha) return { ok: false, why: "captcha" };
    let box = q(".cs-loginbox");
    let form = box && box.querySelector(".cs-form");
    const loginMode = () => !!(form && shown(box) && shown(form.querySelector(".cs-user")) && shown(form.querySelector(".cs-pass")) &&
      !shown(form.querySelector(".cs-invite")) && !shown(form.querySelector(".cs-code")));
    if (!loginMode()) {
      if (form && shown(box)) { const x = form.querySelector(".cs-cancel"); if (x) x.click(); }
      const mail = q(".cs-key-mail .cs-mail-login");
      const opener = shown(mail) ? mail : (shown(loginBtn) ? loginBtn : null);
      if (!opener) return { ok: false, why: keyDoor ? "keydoor" : "noform" };
      opener.click();
      box = q(".cs-loginbox");
      form = box && box.querySelector(".cs-form");
    }
    if (!form || !shown(box)) return { ok: false, why: "noform" };
    const userEl = form.querySelector(".cs-user"), passEl = form.querySelector(".cs-pass");
    if (!shown(userEl) || !shown(passEl)) return { ok: false, why: "noform" };
    const termsRow = form.querySelector(".cs-terms-row"), termsOk = form.querySelector(".cs-terms-ok");
    if (shown(termsRow) && !(termsOk && termsOk.checked)) return { ok: false, why: "terms" };
    const setVal = (el, v) => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      set.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    setVal(userEl, ${U});
    setVal(passEl, ${P});
    const go = form.querySelector(".cs-ok");
    if (go) {
      if (go.disabled) return { ok: false, why: "busy" }; // the game's own once() is still running
      go.click();
    } else if (typeof form.requestSubmit === "function") form.requestSubmit();
    else form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    return { ok: true, submitted: true };
  })()`;
}

async function autoLogin(n) {
  const result = (ok, why) => ({ ok: !!ok, why: ok ? "" : String(why || ""), state: snapshot() });
  const s = slots.get(n);
  if (s && s.autologinBusy) return result(false, "busy");
  if (!s || !s.win || s.win.isDestroyed()) { log("slot.autologin", { slot: n, ok: false, why: "closed" }); return result(false, "closed"); }
  const c = creds[n];
  if (!c || !c.user || !c.pass) { log("slot.autologin", { slot: n, ok: false, why: "nocreds" }); return result(false, "nocreds"); }
  let pass = "";
  try {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("no-dpapi");
    pass = safeStorage.decryptString(Buffer.from(String(c.pass), "base64"));
  } catch { log("slot.autologin", { slot: n, ok: false, why: "nocreds" }); return result(false, "nocreds"); }
  if (!pass) { log("slot.autologin", { slot: n, ok: false, why: "nocreds" }); return result(false, "nocreds"); }
  s.autologinBusy = true;
  let ok = false, why = "";
  try {
    let r = null;
    try {
      r = await withTimeout(s.win.webContents.executeJavaScript(autoLoginScript(c.user, pass), false), 8000);
    } catch { r = null; }
    if (!r || typeof r !== "object") why = "page";
    else if (!r.ok) why = String(r.why || "").replace(/[^a-z]/g, "").slice(0, 16) || "page"; // page text never reaches the log
    else if (r.submitted) {
      // the game's submit is async (O.loginUsername); give it the same ~1.5 s the contract asks
      await new Promise((res) => setTimeout(res, 1500));
      const chk = await withTimeout(s.win.webContents.executeJavaScript(AUTOLOGIN_CHECK_JS, false), 4000).catch(() => null);
      if (chk && chk.captcha) why = "captcha"; // the game's own bot check opened after the press
      else if (chk && chk.form && chk.err) why = "refused";
      else ok = true;
    } else ok = true;
  } finally {
    s.autologinBusy = false;
    s.nextAt = 0; // the next poll reads the new screen at once
    log("slot.autologin", { slot: n, ok: ok, why: ok ? "" : why }); // slot + result only, never the password
    broadcast();
  }
  return result(ok, why);
}

module.exports = { autoLogin, autoLoginScript, AUTOLOGIN_CHECK_JS };
