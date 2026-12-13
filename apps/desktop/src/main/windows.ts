import type { AppState, Bounds, ProjectSummary } from "@specwright/engine"

/** What a window tells the registry; main calls these from BrowserWindow's events. */
export interface WindowEvents {
  moved(bounds: Bounds): void
  closed(): void
}

export interface WindowHandle {
  bounds(): Bounds
  focus(): void
  close(): void
}

/** Creates the actual windows: BrowserWindow in the app, a recorder in tests. */
export interface WindowFactory {
  /** A project window, at `bounds` or the default size. */
  project(path: string, bounds: Bounds | undefined, events: WindowEvents): WindowHandle
  welcome(events: WindowEvents): WindowHandle
}

export interface ProjectWindowsDeps {
  readonly appState: Pick<
    AppState,
    "recordOpened" | "windowOpened" | "windowMoved" | "windowClosed" | "quitting" | "windowsOpenAtQuit" | "lastBounds"
  >
  readonly describeProject: (path: string) => Promise<ProjectSummary>
  readonly factory: WindowFactory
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
}

/** One window per project, remembered in the engine's app state (spec #35, ticket #37). */
export function createProjectWindows({ appState, describeProject, factory }: ProjectWindowsDeps): ProjectWindows {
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
          appState.windowClosed(project.path)
        }
      })
      open.set(project.path, handle)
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
    any: () => open.size > 0 || welcomeWindow !== undefined
  }
  return self
}
