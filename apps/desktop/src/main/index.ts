import { execFile } from "node:child_process"
import { homedir } from "node:os"
import { join } from "node:path"
import type { LiveRun } from "@specwright/core"
import {
  applyOnboarding,
  buildProjectImage,
  type Cipher,
  type CommandRunner,
  connectEngine,
  createChat,
  createGitHubAuth,
  createInitialCommit,
  createSetupTokenTerminals,
  createTerminals,
  describeProject,
  type Endpoint,
  gitPrerequisites,
  initializeGit,
  KeychainUnavailableError,
  loginShellPath,
  machineAccounts,
  noProjectLibrary,
  type OnboardingAnswers,
  onboardingView,
  onPath,
  openAppState,
  type Pty,
  type PtySize,
  projectSandboxStatus,
  projectSettingsView,
  readCredential,
  readCredentials,
  SANDBOX_DOWNLOAD,
  SHELL_INTEGRATION,
  type SpawnPty,
  saveProjectSettings,
  sdkChatAgent,
  setGitIdentity,
  shellLaunch,
  startSandbox,
  storeClaudeCredential,
  writeShellIntegration
} from "@specwright/engine"
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  Notification,
  nativeImage,
  safeStorage,
  shell,
  Tray,
  utilityProcess
} from "electron"
import { type IPty, spawn as spawnPty } from "node-pty"
import { toEngineArgs, toEngineEnv } from "../engine/args"
import { eventChannel, type RunNotification, registerHandlers, type ShellEvent } from "../shared/bridge"
import { createProjectEngines, type EngineProcess } from "./engines"
import { createHandlers, forwardChatUpdates } from "./handlers"
import { createRunNotifier } from "./notifications"
import { createSessionOpener } from "./open-session"
import { createQuitGuard, quitDialog } from "./quit"
import { trayMenu } from "./tray"
import { createProjectWindows, type WindowEvents, type WindowHandle } from "./windows"

/** Milliseconds between a project engine's polls of GitHub while its window is visible (brief §5). */
const POLL_INTERVAL_MS = 20_000

/**
 * Forks the project's engine process (`src/engine`) with the GitHub token, read from the keychain
 * as it opens, and connects to it over its IPC adapter. Messages posted while the token is read
 * wait for the process.
 */
function spawnEngine(root: string, githubToken: () => Promise<string | undefined>, onExit: (code: number) => void): EngineProcess {
  let child: Electron.UtilityProcess | undefined
  let stopping = false
  const queued: unknown[] = []
  const listeners = new Set<(message: unknown) => void>()
  // The main side's UtilityProcess emits the message itself, not `{ data }` (see electronPortEndpoint).
  const endpoint: Endpoint = {
    post: (message) => (child ? child.postMessage(message) : queued.push(message)),
    listen(onMessage) {
      listeners.add(onMessage)
      return () => listeners.delete(onMessage)
    }
  }
  const engine = connectEngine(endpoint)
  void githubToken()
    .catch(() => undefined)
    .then((token) => {
      if (stopping) return
      const forked = utilityProcess.fork(join(import.meta.dirname, "engine.js"), toEngineArgs({ root, pollInterval: POLL_INTERVAL_MS }), {
        serviceName: "Specwright engine",
        env: toEngineEnv(process.env, token)
      })
      child = forked
      forked.on("message", (message) => {
        for (const l of listeners) l(message)
      })
      for (const message of queued.splice(0)) forked.postMessage(message)
      // A dead process answers nothing: closing rejects every pending call with the reason.
      forked.once("exit", (code) => {
        engine.close()
        if (!stopping) onExit(code)
      })
    })
  return {
    engine,
    stop: () => {
      stopping = true
      engine.close()
      child?.kill()
    }
  }
}

/** How long ⌘Q → Stop waits for the live runs' `run.finish` before it quits anyway. */
const STOP_TIMEOUT_MS = 30_000

/**
 * The tray, present only while a run is live (ADR 0003, ticket #48): its title in the menu bar
 * counts the runs, and its menu lists them, each opening its project.
 */
function createRunsTray(open: (project: string) => void, quit: () => void) {
  let tray: Tray | undefined
  return (live: readonly LiveRun[]) => {
    const menu = trayMenu(live)
    if (menu === undefined) {
      tray?.destroy()
      tray = undefined
      return
    }
    tray ??= new Tray(nativeImage.createEmpty())
    tray.setTitle(menu.title)
    tray.setToolTip(menu.title)
    tray.setContextMenu(
      Menu.buildFromTemplate([
        ...menu.runs.map(({ label, project }) => ({ label, click: () => open(project) })),
        { type: "separator" as const },
        { label: menu.quit, click: quit }
      ])
    )
  }
}

/** OS notifications shown and not yet clicked or closed: held so a collected one keeps its click handler. */
const shownNotifications = new Set<Notification>()

/** Shows a run's notification through the OS (#56); `onClick` runs when it is clicked. */
function showOsNotification({ title, body }: RunNotification, onClick: () => Promise<void>): void {
  if (!Notification.isSupported()) return
  const notification = new Notification({ title, body })
  shownNotifications.add(notification)
  notification.on("click", () => {
    shownNotifications.delete(notification)
    void onClick()
  })
  notification.on("close", () => shownNotifications.delete(notification))
  notification.show()
}

/** Runs a command on the login shell's PATH, as `gh auth token`; a missing command rejects with `ENOENT`. */
const runCommand: CommandRunner = (command, args) =>
  new Promise((resolve, reject) => {
    execFile(command, [...args], { timeout: 30_000 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") return reject(error)
      resolve({ exitCode: typeof error?.code === "number" ? error.code : 0, stdout, stderr })
    })
  })

/** The user's login shell: it runs `claude setup-token` and gives the PATH `claude` and `gh` are found on. */
const SHELL = process.env.SHELL || "/bin/zsh"

/** Adapts a node-pty process to the engine's `Pty` port. */
function toPty(pty: IPty): Pty {
  return {
    onData: (listener) => void pty.onData(listener),
    onExit: (listener) => void pty.onExit(listener),
    write: (data) => pty.write(data),
    resize: ({ cols, rows }) => pty.resize(cols, rows),
    kill: () => pty.kill()
  }
}

/** `claude setup-token` in a pty, through the login shell so its PATH and a missing `claude` read as in Terminal. */
const spawnSetupToken = ({ cols, rows }: PtySize): Pty =>
  toPty(spawnPty(SHELL, ["-ilc", "claude setup-token"], { name: "xterm-256color", cols, rows, cwd: homedir(), env: process.env }))

/**
 * A shell of the terminal panel (#65): the user's login shell in a pty, started in the project's
 * root, with shell integration on zsh and bash (#66) when its scripts were written (`integration`).
 */
const spawnShell =
  (integration: string | undefined): SpawnPty =>
  ({ cwd, cols, rows }) => {
    const launch = shellLaunch(SHELL, integration, process.env.ZDOTDIR)
    const env = { ...process.env, ...launch.env }
    return toPty(spawnPty(launch.file, [...launch.args], { name: "xterm-256color", cols, rows, cwd, env }))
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
    focused: () => !window.isDestroyed() && window.isFocused(),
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
  const github = createGitHubAuth({ state: appState, cipher: keychain, run: runCommand })
  /** The verification page of the code last requested; only that page is opened. */
  let verification: { uri: string; code: string } | undefined
  const tellWindows = () => windows.broadcast(eventChannel("credentialsChanged"), null)
  /** What this machine has for onboarding: the accounts, and the sandbox the answers would configure. */
  const machine = async (project: string, answers: OnboardingAnswers) => ({
    ...machineAccounts(appState),
    sandbox: await projectSandboxStatus(project, answers, runCommand)
  })
  const showRuns = createRunsTray(
    (project) => void windows.open(project),
    () => app.quit()
  )
  const engines = createProjectEngines((root, onExit) => spawnEngine(root, () => readCredential(appState, keychain, "github"), onExit), {
    // A 401 on any GitHub call marks the account once; every window then shows "Reconnect needed".
    onUnauthorized: () => {
      if (github.unauthorized()) tellWindows()
    },
    onRuns: showRuns,
    // The Build screen follows these after reading the run's history (#52); a closed window gets nothing.
    onRunEvent: (project, event, run) => {
      windows.send(project, eventChannel("runEvent"), event)
      notifier.notify(project, event, run)
    },
    onOutput: (project, block) => windows.send(project, eventChannel("workerOutput"), block),
    onLibraryChange: (project) => windows.send(project, eventChannel("libraryChanged"), null)
  })
  // The engine raises no notification (#19): main maps run events to them, for runs started with Notify on (#56).
  const notifier = createRunNotifier({
    window: (project) => windows.state(project),
    toast: (notification) => windows.send(notification.project, eventChannel("runNotification"), notification),
    show: showOsNotification,
    open: (project) => windows.open(project),
    openBuild: (project, spec) => windows.send(project, eventChannel("openBuild"), spec)
  })
  const setupToken = createSetupTokenTerminals({
    spawn: spawnSetupToken,
    store: (token) => storeClaudeCredential(appState, keychain, token),
    emit: (path, event) => {
      if (event.type === "output") windows.send(path, eventChannel("terminalOutput"), event.data)
      else if (event.type === "captured") windows.send(path, eventChannel("claudeCaptured"), event.result)
      else windows.send(path, eventChannel("terminalExit"), event.code)
    }
  })
  // Without the scripts, shells start plain: no blocks, ⌘I takes the last lines.
  const integration = await writeShellIntegration(SHELL_INTEGRATION).then(
    () => SHELL_INTEGRATION,
    () => undefined
  )
  const terminals = createTerminals({
    spawn: spawnShell(integration),
    // Typed as the bridge's `ShellEvent`: the engine's `TerminalEvent` must stay assignable to it.
    emit: (project, event: ShellEvent) => windows.send(project, eventChannel("shellEvent"), event)
  })
  const windows = createProjectWindows({
    appState,
    describeProject,
    engines,
    // A closed window ends its setup-token command and its shells; shells are never restored (#65).
    terminals: {
      stop: (project) => {
        setupToken.stop(project)
        terminals.closeAll(project)
      }
    },
    factory: {
      project: (path, bounds, events) => browserWindow(bounds ?? { width: 1440, height: 900 }, { project: path }, events),
      welcome: (events) => browserWindow({ width: 960, height: 640 }, {}, events)
    }
  })

  // Chat runs here, not in a project's engine, because a session can exist without a project (spec #50).
  // A chip is read in its project's engine, where the tracker is, when its message is sent (#60).
  // The Library of sessions without a project: global items only, their inclusion in app.db (#80).
  const welcomeLibrary = noProjectLibrary({ home: homedir(), state: appState })
  // A global file changed by hand, by the agent or in a project window: the Welcome window's Library reads again.
  void welcomeLibrary.watch(() => windows.send(null, eventChannel("libraryChanged"), null))
  const chat = createChat({
    agent: sdkChatAgent(),
    state: appState,
    attach: async (project, chips) => [...(await engines.get(project).attachments(chips))],
    // The Library is read in the project's engine too, from the working tree (ADR 0008, #77);
    // a session without a project reads the Welcome window's, its settings in app.db (#80).
    knowledge: (project) => (project === null ? welcomeLibrary.includedItems() : engines.get(project).includedItems()),
    // So are its skill switches, a session's allowlist (#78).
    skills: (project, roles) => (project === null ? welcomeLibrary.skillAllowlist(roles) : engines.get(project).skillAllowlist(roles)),
    // The tracker tools run in the project's engine too, where its tracker is (ADR 0007, #62).
    tracker: (project) => ({
      trackerTool: (name, input) => engines.get(project).trackerTool(name, input),
      publishProposal: (proposal, hash) => engines.get(project).publishProposal(proposal, hash)
    })
  })
  const sessionOpener = createSessionOpener({
    project: (id) => chat.session(id)?.project,
    isOpen: (window) => windows.state(window) !== "closed",
    open: (window) => (window === null ? Promise.resolve(windows.welcome()) : windows.open(window)),
    send: (window, id) => windows.send(window, eventChannel("openSession"), id)
  })
  forwardChatUpdates(chat, (project, update) =>
    project === null ? windows.broadcast(eventChannel("chatUpdated"), update) : windows.send(project, eventChannel("chatUpdated"), update)
  )

  registerHandlers(
    createHandlers({
      version: app.getVersion(),
      appState,
      noProjectLibrary: welcomeLibrary,
      describeProject,
      setup: {
        view: async (project, answers) => onboardingView(project, answers, await machine(project, answers)),
        apply: async (project, answers) => applyOnboarding(project, answers, await machine(project, answers)),
        settings: (project) => projectSettingsView(project),
        saveSettings: (project, change) => saveProjectSettings(project, change)
      },
      git: {
        initialize: (project, base) => initializeGit(project, base),
        setIdentity: (project, identity) => setGitIdentity(project, identity),
        missing: async (project) => gitPrerequisites(project),
        initialCommit: (project) => createInitialCommit(project)
      },
      credentials: {
        list: () => appState.credentials(),
        saveClaude: (secret) => storeClaudeCredential(appState, keychain, secret),
        remove: (kind) => appState.removeCredential(kind),
        read: () => readCredentials(appState, keychain)
      },
      github: {
        requestCode: async () => {
          const result = await github.requestCode()
          verification = result.ok ? { uri: result.code.verificationUri, code: result.code.userCode } : undefined
          return result
        },
        open: async () => {
          if (verification === undefined) return
          await clipboard.writeText(verification.code)
          await shell.openExternal(verification.uri)
        },
        awaitApproval: () => github.awaitApproval(),
        cancel: () => github.cancel(),
        ghAvailable: () => github.ghAvailable(),
        importGh: () => github.importGh(),
        clientId: () => github.clientId(),
        setClientId: (id) => github.setClientId(id)
      },
      githubChanged: () => {
        engines.reloadAll()
        tellWindows()
      },
      engines,
      setupToken,
      terminals,
      sandbox: {
        status: (project, answers) => projectSandboxStatus(project, answers, runCommand),
        start: (runtime) => startSandbox(runtime, runCommand),
        download: (runtime) => shell.openExternal(SANDBOX_DOWNLOAD[runtime]),
        build: (project, answers) =>
          buildProjectImage(project, answers, (chunk) => windows.send(project, eventChannel("imageOutput"), chunk))
      },
      agents: async () => ({ claude: await onPath("claude") }),
      liveRuns: () => engines.live(),
      browser: { open: (url) => shell.openExternal(url) },
      notifications: notifier,
      chat,
      sessions: sessionOpener,
      windows: {
        open: (path) => windows.open(path),
        openFolder: async () => {
          const chosen = await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] })
          const path = chosen.filePaths[0]
          if (!chosen.canceled && path !== undefined) await windows.open(path)
        },
        chooseFolder: async () => {
          const chosen = await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] })
          return chosen.canceled ? null : (chosen.filePaths[0] ?? null)
        },
        chooseSavePath: async (name) => {
          const chosen = await dialog.showSaveDialog({ defaultPath: join(app.getPath("downloads"), name) })
          return chosen.canceled || chosen.filePath === "" ? null : chosen.filePath
        }
      }
    }),
    (name, listener) => ipcMain.handle(name, (_event, payload: unknown) => listener(payload))
  )

  const quitGuard = createQuitGuard({
    live: () => engines.live(),
    ask: async (live) => {
      const { message, detail, buttons } = quitDialog(live)
      const { response } = await dialog.showMessageBox({ type: "question", message, detail, buttons, defaultId: 1, cancelId: 1 })
      return response === 0 ? "stop" : "keep"
    },
    stopRuns: () => engines.stopRuns(),
    closeWindows: () => windows.closeAll(),
    quit: () => app.quit(),
    stopTimeoutMs: STOP_TIMEOUT_MS
  })
  // ⌘Q with a live run asks Stop or Keep in background first (ticket #48).
  app.on("before-quit", (event) => {
    if (quitGuard.mayQuit()) windows.quitting()
    else event.preventDefault()
  })
  app.on("will-quit", () => {
    chat.close()
    appState.close()
  })
  app.on("activate", () => {
    if (!windows.any()) windows.welcome()
  })
  await windows.restore()
})

// Closing the last window keeps the app in the dock (macOS); it quits only on ⌘Q.
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit()
})
