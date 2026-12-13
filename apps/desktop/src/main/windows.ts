import type { AppState, Bounds, ProjectSummary } from "@specwright/engine"
import { type OverviewUpdate, sendEvent } from "../shared/bridge"

/** What a window tells the registry; main calls these from BrowserWindow's events. */
export interface WindowEvents {
  moved(bounds: Bounds): void
  closed(): void
}

export interface WindowHandle {
  /** Sends a bridge event to the window (`webContents.send`). */
  send(ipcName: string, payload: unknown): void
  bounds(): Bounds
  /** Whether the window has the keyboard focus (`isFocused`). */
  focused(): boolean
  focus(): void
  close(): void
}

/** Creates the actual windows: BrowserWindow in the app, a recorder in tests. */
export interface WindowFactory {
  /** A project window, at `bounds` or the default size. */
  project(path: string, bounds: Bounds | undefined, events: WindowEvents): WindowHandle
  welcome(events: WindowEvents): WindowHandle
}

/** Starts and stops each project's engine process (`createProjectEngines`). */
export interface ProjectEngineHost {
  /** Starts the project's engine; its overview updates go to `onUpdate`. */
  start(path: string, onUpdate: (update: OverviewUpdate) => void): void
  stop(path: string): void
}

export interface ProjectWindowsDeps {
  readonly appState: Pick<
    AppState,
    "recordOpened" | "windowOpened" | "windowMoved" | "windowClosed" | "quitting" | "windowsOpenAtQuit" | "lastBounds"
  >
  readonly describeProject: (path: string) => Promise<ProjectSummary>
  readonly factory: WindowFactory
  /** Each open project's engine lives while its window is open (spec #35, ticket #38). */
  readonly engines: ProjectEngineHost
  /** A project's setup-token terminal ends with its window (ticket #43). */
  readonly terminals: { stop(path: string): void }
}

export interface ProjectWindows {
  /** Opens `path` in its own window, or focuses its window if one is open; closes Welcome. */
  open(path: string, bounds?: Bounds): Promise<void>
  /** On launch: reopens the projects open at quit, at their bounds; otherwise shows Welcome. */
  restore(): Promise<void>
  /** Shows Welcome, or focuses it (the dock icon clicked with no window). */
  welcome(): void
  /** The app is quitting: windows that close from now on reopen on the next launch. */
  quitting(): void
  /** Whether any window is open. */
  any(): boolean
  /** Closes every window, Welcome included: "Keep in background" leaves only the tray (ticket #48). */
  closeAll(): void
  /** The project's window (`null`: Welcome, the window without a project, #81): focused, open but not focused, or closed (#56). */
  state(path: string | null): "focused" | "blurred" | "closed"
  /** Sends a bridge event to the project's window (`null`: Welcome), if it is open. */
  send(path: string | null, ipcName: string, payload: unknown): void
  /** Sends a bridge event to every window, Welcome included (accounts are global to the user). */
  broadcast(ipcName: string, payload: unknown): void
}

/** One window per project, remembered in the engine's app state (spec #35, ticket #37). */
export function createProjectWindows({ appState, describeProject, factory, engines, terminals }: ProjectWindowsDeps): ProjectWindows {
  const open = new Map<string, WindowHandle>()
  let welcomeWindow: WindowHandle | undefined

  const show = (project: ProjectSummary, bounds: Bounds | undefined): void => {
    const existing = open.get(project.path)
    if (existing) {
      existing.focus()
    } else {
      const handle = factory.project(project.path, bounds ?? appState.lastBounds(project.path), {
        moved: (b) => appState.windowMoved(project.path, b),
        closed: () => {
          open.delete(project.path)
          engines.stop(project.path)
          terminals.stop(project.path)
          appState.windowClosed(project.path)
        }
      })
      open.set(project.path, handle)
      engines.start(project.path, (update) => sendEvent(handle.send, "overviewUpdated", update))
      appState.windowOpened(project.path, handle.bounds())
    }
    welcomeWindow?.close()
  }

  const self: ProjectWindows = {
    async open(path, bounds) {
      const project = await describeProject(path)
      appState.recordOpened(project)
      show(project, bounds)
    },
    async restore() {
      for (const { project, bounds } of appState.windowsOpenAtQuit()) show(await describeProject(project), bounds)
      if (!self.any()) self.welcome()
    },
    welcome() {
      if (welcomeWindow) {
        welcomeWindow.focus()
        return
      }
      welcomeWindow = factory.welcome({
        moved: () => {},
        closed: () => {
          welcomeWindow = undefined
        }
      })
    },
    quitting: () => appState.quitting(),
    any: () => open.size > 0 || welcomeWindow !== undefined,
    closeAll() {
      for (const handle of [...open.values(), ...(welcomeWindow ? [welcomeWindow] : [])]) handle.close()
    },
    state(path) {
      const handle = path === null ? welcomeWindow : open.get(path)
      return handle === undefined ? "closed" : handle.focused() ? "focused" : "blurred"
    },
    send: (path, ipcName, payload) => (path === null ? welcomeWindow : open.get(path))?.send(ipcName, payload),
    broadcast(ipcName, payload) {
      for (const handle of [...open.values(), ...(welcomeWindow ? [welcomeWindow] : [])]) handle.send(ipcName, payload)
    }
  }
  return self
}
