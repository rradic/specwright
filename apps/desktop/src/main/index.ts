import { join } from "node:path"
import { app, BrowserWindow, ipcMain } from "electron"
import { registerHandlers } from "../shared/bridge"
import { createHandlers } from "./handlers"

/** Main only wires: windows and IPC (CODING_STANDARDS, Boundaries 3). */
function createWindow(): void {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: "#0F0F10",
    show: false,
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  window.once("ready-to-show", () => window.show())

  const devServer = process.env.ELECTRON_RENDERER_URL
  if (devServer) void window.loadURL(devServer)
  else void window.loadFile(join(import.meta.dirname, "../renderer/index.html"))
}

void app.whenReady().then(() => {
  registerHandlers(createHandlers({ version: app.getVersion() }), (name, listener) =>
    ipcMain.handle(name, (_event, payload: unknown) => listener(payload))
  )
  createWindow()
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit()
})
