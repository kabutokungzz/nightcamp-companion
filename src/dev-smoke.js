"use strict";

// Development self-check, only when NC_SMOKE=1:
//   mobile HUD on/off, park (hide) and wake on slot 1, each result written to the normal log.
// It is not part of the app's normal path; the manager never calls it.
module.exports = async function smoke({ slots, setMobile, parkSlot, sleepSlot, wakeSlot, log, wait }) {
  const n = 1;
  const s = slots.get(n);
  if (!s) { log("smoke.no-slot", {}); return; }
  const mob = async () => {
    try {
      return await s.win.webContents.executeJavaScript(
        '({ mob: document.documentElement.classList.contains("mob"), port: document.documentElement.classList.contains("mob-port"), touch: (() => { try { return localStorage.getItem("nightcamp.touch.v1"); } catch (e) { return "blocked"; } })(), w: innerWidth, h: innerHeight })');
    } catch (e) { return { error: String(e && e.message) }; }
  };
  await wait(12000);
  log("smoke.before", await mob());
  await setMobile(n, true);
  await wait(14000);
  log("smoke.mobile.on", await mob());
  parkSlot(n, true);
  await wait(2500);
  log("smoke.park", { visible: s.win.isVisible(), parked: s.parked });
  parkSlot(n, false);
  await wait(2500);
  log("smoke.wake", { visible: s.win.isVisible(), parked: s.parked });
  sleepSlot(n);
  await wait(5000);
  log("smoke.sleep", { inMap: slots.has(n), win: !!(slots.get(n) && slots.get(n).win) });
  wakeSlot(n);
  await wait(16000);
  const w = slots.get(n);
  log("smoke.sleep.wake", { open: !!(w && w.win), kind: w && w.status && w.status.kind });
  log("smoke.done", {});
};
