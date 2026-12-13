import type { BridgeHandlers, OnboardingAnswers, OnboardingView, ProjectOverview, ProjectSummary, RecentProject } from "../shared/bridge"

/** What a handler asks of a project's engine (`Engine`, over its IPC adapter). */
export interface ProjectEngine {
  overview(): Promise<ProjectOverview>
  refresh(): Promise<void>
  pause(): Promise<void>
  resume(): Promise<void>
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
  /** The engine's `onboardingView` and `applyOnboarding`. */
  readonly setup: {
    view(project: string, answers: OnboardingAnswers): Promise<OnboardingView>
    apply(project: string, answers: OnboardingAnswers): Promise<void>
  }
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
    }
  }
}
