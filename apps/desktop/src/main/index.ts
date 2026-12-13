import { homedir } from "node:os"
import { join } from "node:path"
import {
  applyOnboarding,
  type Cipher,
  connectEngine,
  describeProject,
  type Endpoint,
  KeychainUnavailableError,
  loginShellPath,
  machineAccounts,
  onboardingView,
  onPath,
  openAppState,
  projectSettingsView,
  readCredentials,
  saveProjectSettings,
  storeClaudeCredential
} from "@specwright/engine"
import { app, BrowserWindow, dialog, ipcMain, safeStorage, utilityProcess } from "electron"
import { spawn as spawnPty } from "node-pty"
import { toEngineArgs } from "../engine/args"
import { registerHandlers } from "../shared/bridge"
import { createProjectEngines, type EngineProcess } from "./engines"
import { createHandlers } from "./handlers"
import { createSetupTokenTerminals, type Pty } from "./terminal"
import { createProjectWindows, type WindowEvents, type WindowHandle } from "./windows"

/** Milliseconds between a project engine's polls of GitHub while its window is visible (brief §5). */
const POLL_INTERVAL_MS = 20_000

/** Forks the project's engine process (`src/engine`) and connects to it over its IPC adapter. */
function spawnEngine(root: string, onExit: (code: number) => void): EngineProcess {
  const child = utilityProcess.fork(join(import.meta.dirname, "engine.js"), toEngineArgs({ root, pollInterval: POLL_INTERVAL_MS }), {
    serviceName: "Specwright engine"
  })
  // The main side's UtilityProcess emits the message itself, not `{ data }` (see electronPortEndpoint).
  const endpoint: Endpoint = {
    post: (message) => child.postMessage(message),
    listen(onMessage) {
      child.on("message", onMessage)
      return () => child.off("message", onMessage)
    }
  }
  const engine = connectEngine(endpoint)
  // A dead process answers nothing: closing rejects every pending call with the reason.
  let stopping = false
  child.once("exit", (code) => {
    engine.close()
    if (!stopping) onExit(code)
  })
  return {
    engine,
    stop: () => {
      stopping = true
      engine.close()
      child.kill()
    }
  }
}

/** The user's login shell: it runs `claude setup-token` and gives the PATH `claude` and `gh` are found on. */
const SHELL = process.env.SHELL || "/bin/zsh"

/** `claude setup-token` in a pty, through the login shell so its PATH and a missing `claude` read as in Terminal. */
function spawnSetupToken(size: { cols: number; rows: number }): Pty {
  const pty = spawnPty(SHELL, ["-ilc", "claude setup-token"], {
    name: "xterm-256color",
    cols: size.cols,
    rows: size.rows,
    cwd: homedir(),
    env: process.env
  })
  return {
    onData: (listener) => void pty.onData(listener),
    onExit: (listener) => void pty.onExit(listener),
    write: (data) => pty.write(data),
    kill: () => pty.kill()
  }
}

/** The OS keychain (`safeStorage`) seals and opens credentials; nothing is stored when it is unavailable. */
const keychain: Cipher = {
  async encrypt(plain) {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new KeychainUnavailableError()
    return safeStorage.encryptStringAsync(plain)
  },
  async decrypt(blob) {
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(blob))
    return { plain: result, reseal: shouldReEncrypt }
  }
}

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
    send: (ipcName, payload) => {
      if (!window.isDestroyed()) window.webContents.send(ipcName, payload)
    },
    bounds: () => window.getBounds(),
    focus: () => {
      if (window.isMinimized()) window.restore()
      window.focus()
    },
    close: () => window.close()
  }
}

void app.whenReady().then(async () => {
  // Opened from the Finder, the app has launchd's bare PATH; adopt the login shell's before anything looks for `claude`.
  if (process.platform !== "win32") {
    const path = await loginShellPath(SHELL)
    if (path) process.env.PATH = path
  }
  const appState = openAppState()
  const engines = createProjectEngines(spawnEngine)
  const terminals = createSetupTokenTerminals({
    spawn: spawnSetupToken,
    store: (token) => storeClaudeCredential(appState, keychain, token),
    send: (path, ipcName, payload) => windows.send(path, ipcName, payload)
  })
  const windows = createProjectWindows({
    appState,
    describeProject,
    engines,
    terminals,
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
        view: (project, answers) => onboardingView(project, answers, machineAccounts(appState)),
        apply: (project, answers) => applyOnboarding(project, answers, machineAccounts(appState)),
        settings: (project) => projectSettingsView(project),
        saveSettings: (project, change) => saveProjectSettings(project, change)
      },
      credentials: {
        list: () => appState.credentials(),
        saveClaude: (secret) => storeClaudeCredential(appState, keychain, secret),
        remove: (kind) => appState.removeCredential(kind),
        read: () => readCredentials(appState, keychain)
      },
      engines,
      terminals,
      agents: async () => ({ claude: await onPath("claude") }),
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
