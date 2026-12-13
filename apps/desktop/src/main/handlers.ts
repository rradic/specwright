import type { BridgeHandlers, OnboardingAnswers, OnboardingView, ProjectSummary, RecentProject } from "../shared/bridge"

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
    }
  }
}
