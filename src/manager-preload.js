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
  openLogs: () => ipcRenderer.invoke("nc:logs"),
  quit: () => ipcRenderer.invoke("nc:quit"),
  onUpdate: (cb) => {
    const handler = (_e, s) => cb(s);
    ipcRenderer.on("nc:update", handler);
    return () => ipcRenderer.off("nc:update", handler);
  },
});
