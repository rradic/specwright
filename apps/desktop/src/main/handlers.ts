import type {
  AgentAvailability,
  BridgeHandlers,
  CredentialKind,
  CredentialSummary,
  OnboardingAnswers,
  OnboardingView,
  ProjectOverview,
  ProjectSettingsView,
  ProjectSummary,
  RecentProject,
  SaveCredentialResult,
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
    settings(project: string): Promise<ProjectSettingsView>
    saveSettings(project: string, change: OnboardingAnswers): Promise<ProjectSettingsView>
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
  /** The engine of each open project (`createProjectEngines`); throws for a project with none. */
  readonly engines: { get(path: string): ProjectEngine }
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
    saveProjectSettings: ({ project, change }) => deps.setup.saveSettings(project, change),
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
