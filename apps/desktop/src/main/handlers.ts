import type {
  AgentAvailability,
  BridgeHandlers,
  CredentialKind,
  CredentialSummary,
  OnboardingAnswers,
  OnboardingView,
  ProjectOverview,
  ProjectSummary,
  RecentProject,
  SaveCredentialResult,
  SettingsResult,
  Started,
  TerminalSize
} from "../shared/bridge"

/** Secrets in clear, as the engine's `start` takes them (the engine's `Credentials`). */
export interface Credentials {
  readonly claude?: string
  readonly github?: string
}

/** What a handler asks of a project's engine (`Engine`, over its IPC adapter). */
export interface ProjectEngine {
  overview(): Promise<ProjectOverview>
  refresh(): Promise<void>
  pause(): Promise<void>
  resume(): Promise<void>
  start(spec: number, options: { readonly credentials: Credentials }): Promise<Started>
}

export interface HandlerDeps {
  /** The packaged app's version (`app.getVersion()`). */
  readonly version: string
  /** The engine's app state (`openAppState`). */
  readonly appState: { recentProjects(): readonly RecentProject[] }
  /** The engine's `describeProject`. */
  readonly describeProject: (path: string) => Promise<ProjectSummary>
  /** The project windows (`createProjectWindows`) and the folder dialog. */
  readonly windows: { open(path: string): Promise<void>; openFolder(): Promise<void> }
  /** The engine's `onboardingView`, `applyOnboarding`, `projectSettingsView` and `saveProjectSettings`. */
  readonly setup: {
    view(project: string, answers: OnboardingAnswers): Promise<OnboardingView>
    apply(project: string, answers: OnboardingAnswers): Promise<void>
    settings(project: string): Promise<SettingsResult>
    saveSettings(project: string, change: OnboardingAnswers): Promise<SettingsResult>
  }
  /** The user's credentials: app state's rows, sealed and opened with `safeStorage` (the engine's `storeClaudeCredential` and `readCredentials`). */
  readonly credentials: {
    list(): readonly CredentialSummary[]
    saveClaude(secret: string): Promise<SaveCredentialResult>
    remove(kind: CredentialKind): void
    /** Decrypts every stored credential; called only as a run starts. */
    read(): Promise<Credentials>
  }
  /** The setup-token terminal of each project window (`createSetupTokenTerminals`). */
  readonly terminals: {
    start(project: string, size: TerminalSize): void
    input(project: string, data: string): void
  }
  /** Whether `claude` is on the PATH (the engine's `onPath`). */
  readonly agents: () => Promise<AgentAvailability>
  /** The engine of each open project (`createProjectEngines`); `get` throws for a project with none. */
  readonly engines: {
    get(path: string): ProjectEngine
    /** Restarts the project's engine so it reads its config again. */
    reload(path: string): void
  }
}

/** One handler per bridge channel; a channel without a handler fails typecheck. */
export function createHandlers(deps: HandlerDeps): BridgeHandlers {
  return {
    appVersion: () => deps.version,
    recentProjects: () => deps.appState.recentProjects(),
    openProject: async (path) => {
      await deps.windows.open(path)
      return undefined
    },
    openFolder: async () => {
      await deps.windows.openFolder()
      return undefined
    },
    projectInfo: (path) => deps.describeProject(path),
    onboarding: ({ project, answers }) => deps.setup.view(project, answers),
    applyOnboarding: async ({ project, answers }) => {
      await deps.setup.apply(project, answers)
      return undefined
    },
    projectSettings: (project) => deps.setup.settings(project),
    saveProjectSettings: async ({ project, change }) => {
      const result = await deps.setup.saveSettings(project, change)
      // The engine read project.yaml when it opened; a saved change must reach it.
      if (result.ok) deps.engines.reload(project)
      return result
    },
    overview: (path) => deps.engines.get(path).overview(),
    refresh: async (path) => {
      await deps.engines.get(path).refresh()
      return undefined
    },
    pausePolling: async (path) => {
      await deps.engines.get(path).pause()
      return undefined
    },
    resumePolling: async (path) => {
      await deps.engines.get(path).resume()
      return undefined
    },
    credentials: () => deps.credentials.list(),
    saveClaudeCredential: (secret) => deps.credentials.saveClaude(secret),
    removeCredential: (kind) => {
      deps.credentials.remove(kind)
      return undefined
    },
    setupTokenStart: ({ project, size }) => {
      deps.terminals.start(project, size)
      return undefined
    },
    terminalInput: ({ project, data }) => {
      deps.terminals.input(project, data)
      return undefined
    },
    agents: () => deps.agents(),
    // Decrypted at this moment and only for the engine; the renderer gets back the run or the refusal.
    start: async ({ project, spec }) => {
      const engine = deps.engines.get(project)
      return engine.start(spec, { credentials: await deps.credentials.read() })
    }
  }
}
