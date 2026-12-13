import { join } from "node:path"
import { applyOnboarding, describeProject, onboardingView, openAppState } from "@specwright/engine"
import { app, BrowserWindow, dialog, ipcMain } from "electron"
import { registerHandlers } from "../shared/bridge"
import { createHandlers } from "./handlers"
import { createProjectWindows, type WindowEvents, type WindowHandle } from "./windows"

/** Main only wires: windows and IPC, to the engine's app state (CODING_STANDARDS, Boundaries 3). */
function browserWindow(
  size: { x?: number; y?: number; width: number; height: number },
  query: Record<string, string>,
  events: WindowEvents
): WindowHandle {
  const window = new BrowserWindow({
    ...size,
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
  const moved = () => events.moved(window.getBounds())
  window.on("moved", moved)
  window.on("resized", moved)
  window.on("close", moved)
  window.on("closed", () => events.closed())

  const devServer = process.env.ELECTRON_RENDERER_URL
  if (devServer) {
    const url = new URL(devServer)
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
    void window.loadURL(url.toString())
  } else {
    void window.loadFile(join(import.meta.dirname, "../renderer/index.html"), { query })
  }
  return {
    bounds: () => window.getBounds(),
    focus: () => {
      if (window.isMinimized()) window.restore()
      window.focus()
    },
    close: () => window.close()
  }
}

void app.whenReady().then(async () => {
  const appState = openAppState()
  const windows = createProjectWindows({
    appState,
    describeProject,
    factory: {
      project: (path, bounds, events) => browserWindow(bounds ?? { width: 1440, height: 900 }, { project: path }, events),
      welcome: (events) => browserWindow({ width: 960, height: 640 }, {}, events)
    }
  })

  registerHandlers(
    createHandlers({
      version: app.getVersion(),
      appState,
      describeProject,
      setup: {
        view: (project, answers) => onboardingView(project, answers),
        apply: (project, answers) => applyOnboarding(project, answers)
      },
      windows: {
        open: (path) => windows.open(path),
        openFolder: async () => {
          const chosen = await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] })
          const path = chosen.filePaths[0]
          if (!chosen.canceled && path !== undefined) await windows.open(path)
        }
      }
    }),
    (name, listener) => ipcMain.handle(name, (_event, payload: unknown) => listener(payload))
  )

  app.on("before-quit", () => windows.quitting())
  app.on("will-quit", () => appState.close())
  app.on("activate", () => {
    if (!windows.any()) windows.welcome()
  })
  await windows.restore()
})

// Closing the last window keeps the app in the dock (macOS); it quits only on ⌘Q.
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit()
})
