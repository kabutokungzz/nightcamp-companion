"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("nc", {
  getState: () => ipcRenderer.invoke("nc:state"),
  open: (n) => ipcRenderer.invoke("nc:slot/open", n),
  focus: (n) => ipcRenderer.invoke("nc:slot/focus", n),
  park: (n, on) => ipcRenderer.invoke("nc:slot/park", n, on),
  reload: (n) => ipcRenderer.invoke("nc:slot/reload", n),
  close: (n) => ipcRenderer.invoke("nc:slot/close", n),
  mobile: (n, on) => ipcRenderer.invoke("nc:slot/mobile", n, on),
  psave: (n, on) => ipcRenderer.invoke("nc:slot/psave", n, on),
  sleep: (n) => ipcRenderer.invoke("nc:slot/sleep", n),
  wake: (n) => ipcRenderer.invoke("nc:slot/wake", n),
  gfx: (n, mode) => ipcRenderer.invoke("nc:slot/gfx", n, mode),
  logout: (n) => ipcRenderer.invoke("nc:slot/logout", n),
  autologin: (n) => ipcRenderer.invoke("nc:slot/autologin", n),
  autoset: (n) => ipcRenderer.invoke("nc:slot/autoset", n),
  auto: (n, on) => ipcRenderer.invoke("nc:slot/auto", n, on),
  safety: (n, on) => ipcRenderer.invoke("nc:slot/safety", n, on),
  defend: (n, on) => ipcRenderer.invoke("nc:slot/defend", n, on),
  autocfg: (n, cfg) => ipcRenderer.invoke("nc:slot/autocfg", n, cfg),
  spot: (n, action) => ipcRenderer.invoke("nc:slot/spot", n, action),
  screenAwake: (n, on) => ipcRenderer.invoke("nc:slot/screen-awake", n, on),
  life: (n, action) => ipcRenderer.invoke("nc:slot/life", n, action),
  sellcfg: (n, p) => ipcRenderer.invoke("nc:slot/sellcfg", n, p),
  trim: (n) => ipcRenderer.invoke("nc:slot/trim", n),
  credsGet: (n) => ipcRenderer.invoke("nc:creds/get", n),
  credsSet: (n, user, pass) => ipcRenderer.invoke("nc:creds/set", n, user, pass),
  credsClear: (n) => ipcRenderer.invoke("nc:creds/clear", n),
  stats: (key, days) => ipcRenderer.invoke("nc:stats", key, days),
  statsHourly: (key, hours) => ipcRenderer.invoke("nc:stats/hourly", key, hours),
  statsCsv: (key, days) => ipcRenderer.invoke("nc:stats/csv", key, days),
  statsList: () => ipcRenderer.invoke("nc:stats/list"),
  openLogs: () => ipcRenderer.invoke("nc:logs"),
  logging: (on) => ipcRenderer.invoke("nc:logging", on),
  notify: (on) => ipcRenderer.invoke("nc:notify", on),
  quit: () => ipcRenderer.invoke("nc:quit"),
  onUpdate: (cb) => {
    const handler = (_e, s) => cb(s);
    ipcRenderer.on("nc:update", handler);
    return () => ipcRenderer.off("nc:update", handler);
  },
});
