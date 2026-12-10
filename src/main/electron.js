"use strict";

// The main process's only door to Electron. The QA harness replaces Notification/shell
// through these globals before requiring the app; the real app always gets the real ones.
const el = require("electron");

module.exports = {
  app: el.app,
  BrowserWindow: el.BrowserWindow,
  ipcMain: el.ipcMain,
  Menu: el.Menu,
  screen: el.screen,
  powerMonitor: el.powerMonitor,
  session: el.session,
  safeStorage: el.safeStorage,
  Notification: global.__NCNotification || el.Notification,
  shell: global.__NCShell || el.shell,
};
