import { isPullRequestUrl } from "@specwright/core"
import {
  type AgentAvailability,
  type ApprovalAnswer,
  type ArtifactView,
  type BridgeHandlers,
  type BuildPrompt,
  type ChatUpdate,
  type Chip,
  type ChipChoices,
  type ConnectGitHubResult,
  type CredentialKind,
  type CredentialSummary,
  type DeviceCodeResult,
  type DocumentRef,
  type EditableTab,
  type GitHubClientId,
  type ImageBuilt,
  type IncludedItem,
  type Inclusion,
  type InclusionRole,
  type InclusionTab,
  type InclusionView,
  type ItemView,
  type KnowledgeDocument,
  type KnowledgeList,
  type LibraryScope,
  type LiveRun,
  type NewKind,
  type OnboardingAnswers,
  type OnboardingView,
  type PermissionMode,
  type Prerequisite,
  type Problem,
  type ProjectFile,
  type ProjectOverview,
  type ProjectSummary,
  type ProjectTabs,
  type PromptComparison,
  type Proposal,
  type PublishResult,
  type RecentProject,
  type RolesMapStatus,
  type RoundPlan,
  type RuleItem,
  type RuleScope,
  type RunHistory,
  type RunSummary,
  type SandboxRuntime,
  type SandboxStatus,
  type SaveCredentialResult,
  type SaveItemResult,
  type SessionBlock,
  type SessionDeleteResult,
  type SessionEvent,
  type SessionHistory,
  type SessionHistoryQuery,
  type SessionRecord,
  type SessionStatus,
  type SessionToOpen,
  type SettingsResult,
  type ShellOutput,
  type ShellView,
  type SkillInclusionEntry,
  type SkillItem,
  type SkillScope,
  type SlashCommand,
  type Started,
  sessionOf,
  type TakeOver,
  type TerminalSize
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
  start(spec: number, options: { readonly credentials: Credentials; readonly notify?: boolean }): Promise<Started>
  plan(spec: number): Promise<RoundPlan>
  history(spec: number, run: string): Promise<RunHistory>
  runs(spec: number): Promise<readonly RunSummary[]>
  exportRun(spec: number, run: string, path: string): Promise<void>
  stopRun(run: string): Promise<void>
  stopWorker(run: string, ticket: number): Promise<void>
  instruct(run: string, ticket: number, text: string): Promise<void>
  retry(ticket: number): Promise<void>
  takeOver(spec: number, run: string, ticket: number): Promise<TakeOver>
  handBack(ticket: number, message: string): Promise<void>
  discardTakeOver(ticket: number): Promise<void>
  chipChoices(): Promise<ChipChoices>
  /** Each chip's content read now (the engine's `attachments`). */
  attachments(chips: readonly Chip[]): Promise<readonly SessionBlockOf<"attachment">[]>
  item(number: number): Promise<ItemView>
  problems(): Promise<readonly Problem[]>
  knowledge(): Promise<KnowledgeList>
  knowledgeDocument(scope: LibraryScope, path: string): Promise<KnowledgeDocument>
  rules(): Promise<readonly RuleItem[]>
  ruleDocument(scope: RuleScope, path: string): Promise<{ readonly content: string; readonly hash: string }>
  skills(): Promise<readonly SkillItem[]>
  skillDocument(scope: SkillScope, path: string): Promise<{ readonly content: string }>
  inclusion(): Promise<InclusionView>
  setInclusion(tab: InclusionTab, scope: LibraryScope, path: string, inclusion: Inclusion): Promise<void>
  rolesMap(): Promise<RolesMapStatus>
  regenerateRolesMap(): Promise<void>
  addRolesImport(): Promise<void>
  /** Every document and agent rule with its inclusion and content (the engine's `includedItems`), for chat sessions (#77). */
  includedItems(): Promise<readonly IncludedItem[]>
  skillInclusion(): Promise<readonly SkillInclusionEntry[]>
  setSkillInclusion(scope: SkillScope, path: string, inclusion: Inclusion): Promise<void>
  /** The names of the skills included for any of `roles` (the engine's `skillAllowlist`), a chat session's allowlist (#78). */
  skillAllowlist(roles: readonly InclusionRole[]): Promise<readonly string[]>
  saveDocument(tab: EditableTab, scope: RuleScope, path: string, content: string, hash: string): Promise<SaveItemResult>
  createDocument(scope: LibraryScope, kind: NewKind, name: string): Promise<DocumentRef>
  deleteDocument(tab: EditableTab, scope: RuleScope, path: string): Promise<void>
  customizePrompt(prompt: BuildPrompt): Promise<DocumentRef>
  compareWithDefault(prompt: BuildPrompt): Promise<PromptComparison>
  revertPrompt(prompt: BuildPrompt): Promise<void>
  projectFile(path: string): Promise<ProjectFile>
  saveItem(number: number, body: string, hash: string): Promise<SaveItemResult>
  markReady(ticket: number): Promise<void>
  /** One of the chat agent's tracker tools, run over the tracker (#62). */
  trackerTool(name: string, input: unknown): Promise<{ readonly text: string; readonly isError: boolean; readonly proposal?: Proposal }>
  publishProposal(proposal: Proposal, hash?: string): Promise<PublishResult>
}

type SessionBlockOf<K extends SessionBlock["kind"]> = Omit<SessionBlock & { kind: K }, "kind">

/** What a handler asks of the chat (the engine's `Chat`, run in main). */
export interface ChatSessions {
  create(request: { readonly project: string | null; readonly model?: string }): SessionRecord
  session(id: string): SessionRecord | undefined
  sessions(project: string | null): readonly SessionRecord[]
  events(session: string): readonly SessionEvent[]
  history(query: SessionHistoryQuery): SessionHistory
  remove(sessions: readonly string[]): Promise<SessionDeleteResult>
  exportSession(session: string, path: string): Promise<void>
  status(session: string): SessionStatus
  send(session: string, text: string, chips?: readonly Chip[]): Promise<void>
  commands(session: string): Promise<readonly SlashCommand[]>
  projectCommands(project: string | null): Promise<readonly SlashCommand[]>
  interrupt(session: string): Promise<void>
  rename(session: string, title: string): SessionRecord
  approve(session: string, id: string, answer: ApprovalAnswer): Promise<void>
  setMode(session: string, mode: PermissionMode): Promise<SessionRecord>
  defaultModel(): string
  setDefaultModel(model: string): string
  setModel(session: string, model: string): Promise<SessionRecord>
  artifact(session: string, id: string): Promise<ArtifactView>
  accept(session: string, id: string): Promise<void>
  discard(session: string, id: string): Promise<void>
  saveFile(session: string, id: string, content: string): Promise<void>
  acceptProposal(session: string, id: string, hash?: string): Promise<PublishResult>
  startMove(session: string, folder: string): void
  pendingMove(folder: string): string | undefined
  moveClashes(session: string, folder: string): Promise<readonly string[]>
  move(session: string, folder: string, replace: readonly string[]): Promise<SessionRecord>
  startTakeOver(request: {
    readonly project: string
    readonly ticket: number
    readonly spec?: number
    readonly label: string
    readonly context: string
    readonly text: string
  }): SessionRecord
  proposeCommitMessage(session: string): Promise<string>
  endTakeOver(session: string): Promise<SessionRecord>
  discardProposal(session: string, id: string): Promise<void>
  subscribe(listener: (update: ChatUpdate) => void): () => void
}

/**
 * Sends each chat update to the window of its session's project; one of a session without a
 * project goes to `send(null, …)`. Returns a function that stops forwarding.
 */
export function forwardChatUpdates(chat: ChatSessions, send: (project: string | null, update: ChatUpdate) => void): () => void {
  return chat.subscribe((update) => {
    // The windows of sessions without a project drop a moved one; its project's window adds it.
    if (update.kind === "moved") send(null, update)
    const id = sessionOf(update)
    const project = update.kind === "session" || update.kind === "moved" ? update.session.project : chat.session(id)?.project
    if (project !== undefined) send(project, update)
  })
}

export interface HandlerDeps {
  /** The packaged app's version (`app.getVersion()`). */
  readonly version: string
  /** The engine's app state (`openAppState`). */
  readonly appState: {
    recentProjects(): readonly RecentProject[]
    tabs(project: string): ProjectTabs
    saveTabs(project: string, tabs: ProjectTabs): void
  }
  /** The engine's `describeProject`. */
  readonly describeProject: (path: string) => Promise<ProjectSummary>
  /** The project windows (`createProjectWindows`) and the folder dialog. */
  readonly windows: {
    open(path: string): Promise<void>
    openFolder(): Promise<void>
    /** The OS folder dialog; `null` when cancelled. */
    chooseFolder(): Promise<string | null>
    /** The OS save dialog, offering `name`; `null` when cancelled. */
    chooseSavePath(name: string): Promise<string | null>
  }
  /** The engine's `onboardingView`, `applyOnboarding`, `projectSettingsView` and `saveProjectSettings`. */
  readonly setup: {
    view(project: string, answers: OnboardingAnswers): Promise<OnboardingView>
    apply(project: string, answers: OnboardingAnswers): Promise<void>
    settings(project: string): Promise<SettingsResult>
    saveSettings(project: string, change: OnboardingAnswers): Promise<SettingsResult>
  }
  /** The project's git prerequisites (the engine's `initializeGit`, `setGitIdentity`, `missingPrerequisites` and `createInitialCommit`). */
  readonly git: {
    initialize(project: string, base: string): Promise<void>
    setIdentity(project: string, identity: { readonly name: string; readonly email: string }): Promise<void>
    missing(project: string): Promise<readonly Prerequisite[]>
    initialCommit(project: string): Promise<void>
  }
  /** The user's credentials: app state's rows, sealed and opened with `safeStorage` (the engine's `storeClaudeCredential` and `readCredentials`). */
  readonly credentials: {
    list(): readonly CredentialSummary[]
    saveClaude(secret: string): Promise<SaveCredentialResult>
    remove(kind: CredentialKind): void
    /** Decrypts every stored credential; called only as a run starts. */
    read(): Promise<Credentials>
  }
  /** The GitHub account (the engine's `createGitHubAuth`), and the browser and clipboard for the device flow's code. */
  readonly github: {
    requestCode(): Promise<DeviceCodeResult>
    /** Copies the requested code and opens its verification page; nothing without a requested code. */
    open(): Promise<void>
    awaitApproval(): Promise<ConnectGitHubResult>
    cancel(): void
    ghAvailable(): Promise<boolean>
    importGh(): Promise<ConnectGitHubResult>
    clientId(): GitHubClientId
    setClientId(id: string): void
  }
  /** The GitHub account was connected, replaced or removed: every engine reads it again and every window is told. */
  readonly githubChanged: () => void
  /** The setup-token terminal of each project window (`createSetupTokenTerminals`). */
  readonly setupToken: {
    start(project: string, size: TerminalSize): void
    input(project: string, data: string): void
  }
  /** The terminal panel's shells of every project window (the engine's `createTerminals`, #65). */
  readonly terminals: {
    open(project: string, size: TerminalSize, prepared?: string): ShellView
    write(shell: string, data: string): void
    resize(shell: string, size: TerminalSize): void
    close(shell: string): void
    list(project: string): readonly ShellView[]
    lastOutput(shell: string): ShellOutput | undefined
  }
  /** The project's sandbox (the engine's `projectSandboxStatus`, `startSandbox`, `SANDBOX_DOWNLOAD` and `buildProjectImage`). */
  readonly sandbox: {
    status(project: string, answers: OnboardingAnswers): Promise<SandboxStatus>
    start(runtime: SandboxRuntime): Promise<void>
    /** Opens the runtime's download page in the browser. */
    download(runtime: SandboxRuntime): Promise<void>
    /** Builds the image, sending its output to the project's window. */
    build(project: string, answers: OnboardingAnswers): Promise<ImageBuilt>
  }
  /** Whether `claude` is on the PATH (the engine's `onPath`). */
  readonly agents: () => Promise<AgentAvailability>
  /** The browser (`shell.openExternal`). */
  readonly browser: { open(url: string): Promise<void> }
  /** The run notifications (`createRunNotifier`): the Build tab a clicked one left for a window opening. */
  readonly notifications: { takeBuildToOpen(project: string): number | null }
  /** The runs live now across every project (`createProjectEngines`'s `live`). */
  readonly liveRuns: () => readonly LiveRun[]
  /** The engine of each open project (`createProjectEngines`); `get` throws for a project with none. */
  readonly engines: {
    get(path: string): ProjectEngine
    /** Restarts the project's engine so it reads its config again. */
    reload(path: string): void
  }
  /**
   * The Welcome window's Library (the engine's `noProjectLibrary`, #80): the user's global items and
   * their inclusion for sessions without a project, kept in `app.db`. The Library channels reach it for `null`.
   */
  readonly noProjectLibrary: Pick<ProjectEngine, NoProjectLibraryCall>
  /** The chat sessions of every window (the engine's `createChat` over `sdkChatAgent`). */
  readonly chat: ChatSessions
  /** Opens a session in its own window (`createSessionOpener`, #81). */
  readonly sessions: { open(session: SessionToOpen): Promise<void>; take(window: string | null): SessionToOpen | null }
}

/** The Library calls a window without a project makes (#80). */
export type NoProjectLibraryCall =
  | "knowledge"
  | "knowledgeDocument"
  | "rules"
  | "ruleDocument"
  | "skills"
  | "skillDocument"
  | "inclusion"
  | "setInclusion"
  | "skillInclusion"
  | "setSkillInclusion"
  | "saveDocument"
  | "deleteDocument"

/** One handler per bridge channel; a channel without a handler fails typecheck. */
export function createHandlers(deps: HandlerDeps): BridgeHandlers {
  /** The project's Library, in its engine, or the Welcome window's for `null` (#80). */
  const library = (project: string | null): Pick<ProjectEngine, NoProjectLibraryCall> =>
    project === null ? deps.noProjectLibrary : deps.engines.get(project)
  /** A connected account reaches every engine and window before the result goes back. */
  const connected = async (attempt: Promise<ConnectGitHubResult>): Promise<ConnectGitHubResult> => {
    const result = await attempt
    if (result.ok) deps.githubChanged()
    return result
  }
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
    initializeGit: async ({ project, base }) => {
      await deps.git.initialize(project, base)
      return undefined
    },
    setGitIdentity: async ({ project, name, email }) => {
      await deps.git.setIdentity(project, { name, email })
      return undefined
    },
    gitPrerequisites: (project) => deps.git.missing(project),
    createInitialCommit: async (project) => {
      await deps.git.initialCommit(project)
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
    tabs: (project) => deps.appState.tabs(project),
    saveTabs: ({ project, tabs }) => {
      deps.appState.saveTabs(project, tabs)
      return undefined
    },
    credentials: () => deps.credentials.list(),
    saveClaudeCredential: (secret) => deps.credentials.saveClaude(secret),
    removeCredential: (kind) => {
      deps.credentials.remove(kind)
      if (kind === "github") deps.githubChanged()
      return undefined
    },
    githubDeviceCode: () => deps.github.requestCode(),
    githubDeviceOpen: async () => {
      await deps.github.open()
      return undefined
    },
    githubDeviceWait: () => connected(deps.github.awaitApproval()),
    githubDeviceCancel: () => {
      deps.github.cancel()
      return undefined
    },
    githubGhAvailable: () => deps.github.ghAvailable(),
    githubImportGh: () => connected(deps.github.importGh()),
    githubClientId: () => deps.github.clientId(),
    saveGithubClientId: (id) => {
      deps.github.setClientId(id)
      return deps.github.clientId()
    },
    setupTokenStart: ({ project, size }) => {
      deps.setupToken.start(project, size)
      return undefined
    },
    terminalInput: ({ project, data }) => {
      deps.setupToken.input(project, data)
      return undefined
    },
    shells: (project) => deps.terminals.list(project),
    shellOpen: ({ project, size, prepared }) => deps.terminals.open(project, size, prepared),
    shellInput: ({ shell, data }) => {
      deps.terminals.write(shell, data)
      return undefined
    },
    shellResize: ({ shell, size }) => {
      deps.terminals.resize(shell, size)
      return undefined
    },
    shellClose: (shell) => {
      deps.terminals.close(shell)
      return undefined
    },
    shellOutput: (shell) => deps.terminals.lastOutput(shell),
    sandboxStatus: ({ project, answers }) => deps.sandbox.status(project, answers),
    startSandbox: async (runtime) => {
      await deps.sandbox.start(runtime)
      return undefined
    },
    openSandboxDownload: async (runtime) => {
      await deps.sandbox.download(runtime)
      return undefined
    },
    buildImage: ({ project, answers }) => deps.sandbox.build(project, answers),
    agents: () => deps.agents(),
    // Decrypted at this moment and only for the engine; the renderer gets back the run or the refusal.
    start: async ({ project, spec, notify }) => {
      const engine = deps.engines.get(project)
      const credentials = await deps.credentials.read()
      return engine.start(spec, notify === undefined ? { credentials } : { credentials, notify })
    },
    buildPlan: ({ project, spec }) => deps.engines.get(project).plan(spec),
    runs: ({ project, spec }) => deps.engines.get(project).runs(spec),
    runHistory: ({ project, spec, run }) => deps.engines.get(project).history(spec, run),
    liveRuns: (project) => deps.liveRuns().filter((r) => r.project === project),
    stopRun: async ({ project, run }) => {
      await deps.engines.get(project).stopRun(run)
      return undefined
    },
    stopWorker: async ({ project, run, ticket }) => {
      await deps.engines.get(project).stopWorker(run, ticket)
      return undefined
    },
    instruct: async ({ project, run, ticket, text }) => {
      await deps.engines.get(project).instruct(run, ticket, text)
      return undefined
    },
    takeOver: ({ project, spec, run, ticket }) => deps.engines.get(project).takeOver(spec, run, ticket),
    handBack: async ({ project, ticket, message }) => {
      await deps.engines.get(project).handBack(ticket, message)
      return undefined
    },
    discardTakeOver: async ({ project, ticket }) => {
      await deps.engines.get(project).discardTakeOver(ticket)
      return undefined
    },
    retry: async ({ project, ticket }) => {
      await deps.engines.get(project).retry(ticket)
      return undefined
    },
    chooseSavePath: ({ name }) => deps.windows.chooseSavePath(name),
    exportRun: async ({ project, spec, run, path }) => {
      await deps.engines.get(project).exportRun(spec, run, path)
      return undefined
    },
    takeBuildToOpen: (project) => deps.notifications.takeBuildToOpen(project),
    openPullRequest: async (url) => {
      if (!isPullRequestUrl(url)) throw new Error(`${url} is not a GitHub pull request.`)
      await deps.browser.open(url)
      return undefined
    },
    sessionHistory: (query) => deps.chat.history(query),
    deleteSessions: (sessions) => deps.chat.remove(sessions),
    exportSession: async ({ session, path }) => {
      await deps.chat.exportSession(session, path)
      return undefined
    },
    openSession: async (session) => {
      await deps.sessions.open(session)
      return undefined
    },
    takeSessionToOpen: (window) => deps.sessions.take(window),
    chatSessions: (project) => deps.chat.sessions(project).map((session) => ({ session, status: deps.chat.status(session.id) })),
    chatSession: (id) => {
      const session = deps.chat.session(id)
      if (session === undefined) throw new Error(`No session ${id}`)
      return { session, events: deps.chat.events(id), status: deps.chat.status(id) }
    },
    chatCreate: ({ project, model }) => deps.chat.create(model === undefined ? { project } : { project, model }),
    chooseFolder: () => deps.windows.chooseFolder(),
    chatStartMove: async ({ session, folder }) => {
      deps.chat.startMove(session, folder)
      // Opening the folder's window starts onboarding when it is not a project yet (#35's `startOnboarding`).
      await deps.windows.open(folder)
      return undefined
    },
    chatPendingMove: (folder) => deps.chat.pendingMove(folder) ?? null,
    chatMoveClashes: ({ session, folder }) => deps.chat.moveClashes(session, folder),
    chatMove: ({ session, folder, replace }) => deps.chat.move(session, folder, replace),
    chatStartTakeOver: async (request) => deps.chat.startTakeOver(request),
    chatProposeCommit: (session) => deps.chat.proposeCommitMessage(session),
    chatEndTakeOver: (session) => deps.chat.endTakeOver(session),
    chatSend: async ({ session, text, chips }) => {
      await deps.chat.send(session, text, chips)
      return undefined
    },
    chatInterrupt: async (session) => {
      await deps.chat.interrupt(session)
      return undefined
    },
    chatCommands: (session) => deps.chat.commands(session),
    projectCommands: (project) => deps.chat.projectCommands(project),
    chipChoices: (project) => deps.engines.get(project).chipChoices(),
    chatRename: ({ session, title }) => deps.chat.rename(session, title),
    chatApprove: async ({ session, id, answer }) => {
      await deps.chat.approve(session, id, answer)
      return undefined
    },
    chatSetMode: ({ session, mode }) => deps.chat.setMode(session, mode),
    chatModel: () => deps.chat.defaultModel(),
    chatSetDefaultModel: (model) => deps.chat.setDefaultModel(model),
    chatSetModel: ({ session, model }) => deps.chat.setModel(session, model),
    chatArtifact: ({ session, id }) => deps.chat.artifact(session, id),
    chatAccept: async ({ session, id }) => {
      await deps.chat.accept(session, id)
      return undefined
    },
    chatDiscard: async ({ session, id }) => {
      await deps.chat.discard(session, id)
      return undefined
    },
    chatAcceptProposal: ({ session, id, hash }) => deps.chat.acceptProposal(session, id, hash),
    chatDiscardProposal: async ({ session, id }) => {
      await deps.chat.discardProposal(session, id)
      return undefined
    },
    chatSaveFile: async ({ session, id, content }) => {
      await deps.chat.saveFile(session, id, content)
      return undefined
    },
    problems: (project) => deps.engines.get(project).problems(),
    projectFile: ({ project, path }) => deps.engines.get(project).projectFile(path),
    knowledge: (project) => library(project).knowledge(),
    knowledgeDocument: ({ project, scope, path }) => library(project).knowledgeDocument(scope, path),
    rules: (project) => library(project).rules(),
    ruleDocument: ({ project, scope, path }) => library(project).ruleDocument(scope, path),
    skills: (project) => library(project).skills(),
    skillDocument: ({ project, scope, path }) => library(project).skillDocument(scope, path),
    inclusion: (project) => library(project).inclusion(),
    async setInclusion({ project, tab, scope, path, inclusion }) {
      await library(project).setInclusion(tab, scope, path, inclusion)
      return undefined
    },
    rolesMap: (project) => deps.engines.get(project).rolesMap(),
    async regenerateRolesMap(project) {
      await deps.engines.get(project).regenerateRolesMap()
      return undefined
    },
    async addRolesImport(project) {
      await deps.engines.get(project).addRolesImport()
      return undefined
    },
    skillInclusion: (project) => library(project).skillInclusion(),
    async setSkillInclusion({ project, scope, path, inclusion }) {
      await library(project).setSkillInclusion(scope, path, inclusion)
      return undefined
    },
    saveDocument: ({ project, tab, scope, path, content, hash }) => library(project).saveDocument(tab, scope, path, content, hash),
    createDocument: ({ project, scope, kind, name }) => deps.engines.get(project).createDocument(scope, kind, name),
    async deleteDocument({ project, tab, scope, path }) {
      await library(project).deleteDocument(tab, scope, path)
      return undefined
    },
    customizePrompt: ({ project, prompt }) => deps.engines.get(project).customizePrompt(prompt),
    compareWithDefault: ({ project, prompt }) => deps.engines.get(project).compareWithDefault(prompt),
    async revertPrompt({ project, prompt }) {
      await deps.engines.get(project).revertPrompt(prompt)
      return undefined
    },
    item: ({ project, number }) => deps.engines.get(project).item(number),
    saveItem: ({ project, number, body, hash }) => deps.engines.get(project).saveItem(number, body, hash),
    markReady: async ({ project, ticket }) => {
      await deps.engines.get(project).markReady(ticket)
      return undefined
    }
  }
}
