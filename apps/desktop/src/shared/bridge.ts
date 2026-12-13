/**
 * The one typed bridge between the renderer and the main process (CODING_STANDARDS, Boundaries 4).
 *
 * Every channel is declared once, in `channels`, with its payload and result types. The preload
 * exposes it as `window.specwright` and main registers its handlers from the same map, so adding a
 * channel means adding one line here and one handler in `main/handlers.ts`; the preload, the
 * renderer and the fake bridge pick it up from the types.
 */

/** A channel's payload and result types; the value carries no data at runtime. */
export interface Channel<Payload, Result> {
  readonly payload?: Payload
  readonly result?: Result
}

const channel = <Payload = undefined, Result = undefined>(): Channel<Payload, Result> => ({})

/** A project's source as the picker shows it; `unset` until it has a `.specwright/project.yaml`. */
export type ProjectSource = "local" | "github" | "unset"

export interface ProjectSummary {
  /** The project's folder, absolute. */
  readonly path: string
  readonly name: string
  readonly source: ProjectSource
}

export interface RecentProject extends ProjectSummary {
  /** When it was last opened, ISO 8601. */
  readonly lastOpened: string
}

/** Onboarding's answers so far (the engine's `OnboardingAnswers`); a key is absent until answered. */
export interface OnboardingAnswers {
  readonly source?: "local" | "github"
  readonly pr?: "github" | "none"
  readonly base?: string
  readonly adr?: string
  readonly glossary?: string
}

export type QuestionId = keyof OnboardingAnswers

/** Why an option is recommended or disabled, as data; the renderer words it from the locale. */
export type Reason =
  | { readonly kind: "githubRemote"; readonly repo: string }
  | { readonly kind: "noGithubRemote" }
  | { readonly kind: "originHead"; readonly branch: string }
  | { readonly kind: "currentBranch"; readonly branch: string }
  | { readonly kind: "noBranch" }
  | { readonly kind: "found"; readonly path: string }
  | { readonly kind: "createdLater" }
  | { readonly kind: "skeleton" }

export interface Question {
  readonly id: QuestionId
  readonly options: readonly { readonly value: string; readonly disabled?: Reason }[]
  readonly recommended: string
  readonly reason: Reason
  readonly answer?: string
}

/** What the engine's `scanRepo` saw in the folder. */
export interface RepoScan {
  readonly root: string
  readonly git: boolean
  readonly hasCommits: boolean
  readonly identity: { readonly name?: string; readonly email?: string }
  readonly remotes: readonly { readonly name: string; readonly url: string }[]
  readonly github?: string
  readonly originHead?: string
  readonly currentBranch?: string
  readonly stack: readonly string[]
  readonly claudeMd: boolean
  readonly skills: readonly string[]
  readonly adr?: string
  readonly glossary?: string
  readonly config: boolean
  readonly gh: boolean
  readonly claude: boolean
}

/** The onboarding screen's data: the scan, the questions and the live `project.yaml`, line by line. */
export interface OnboardingView {
  readonly scan: RepoScan
  readonly questions: readonly Question[]
  readonly yaml: readonly { readonly text: string; readonly undecided: boolean }[]
}

export interface OnboardingRequest {
  /** The project's folder. */
  readonly project: string
  readonly answers: OnboardingAnswers
}

export const channels = {
  /** The running app's version, as packaged. */
  appVersion: channel<undefined, string>(),
  /** Recent projects, most recently opened first. */
  recentProjects: channel<undefined, readonly RecentProject[]>(),
  /** Opens the project at a folder in its own window, or focuses its window if it is already open. */
  openProject: channel<string, undefined>(),
  /** Asks for a folder and opens it as `openProject` does; does nothing when the dialog is cancelled. */
  openFolder: channel<undefined, undefined>(),
  /** The name, path and source of the project at a folder. */
  projectInfo: channel<string, ProjectSummary>(),
  /** Scans the project and returns onboarding's questions and the `project.yaml` the answers would write. */
  onboarding: channel<OnboardingRequest, OnboardingView>(),
  /** Writes the project's setup from complete answers; nothing is committed. */
  applyOnboarding: channel<OnboardingRequest, undefined>()
}

export type Channels = typeof channels
export type ChannelName = keyof Channels
export type PayloadOf<Name extends ChannelName> = Channels[Name] extends Channel<infer P, unknown> ? P : never
export type ResultOf<Name extends ChannelName> = Channels[Name] extends Channel<unknown, infer R> ? R : never

type Call<P, R> = [P] extends [undefined] ? () => Promise<R> : (payload: P) => Promise<R>

/** What the renderer sees as `window.specwright`: one method per channel. */
export type Bridge = { readonly [Name in ChannelName]: Call<PayloadOf<Name>, ResultOf<Name>> }

/** What main registers: one handler per channel, taking the payload and returning the result. */
export type BridgeHandlers = {
  readonly [Name in ChannelName]: [PayloadOf<Name>] extends [undefined]
    ? () => ResultOf<Name> | Promise<ResultOf<Name>>
    : (payload: PayloadOf<Name>) => ResultOf<Name> | Promise<ResultOf<Name>>
}

export const channelNames = Object.keys(channels) as ChannelName[]

/** The IPC channel a bridge channel travels on, shared by the preload and main. */
export const ipcChannel = (name: ChannelName): string => `specwright:${name}`

/** The key the preload exposes the bridge under, as `window[bridgeKey]`. */
export const bridgeKey = "specwright"

/** Builds a bridge whose every method forwards its channel name and payload to `invoke`. */
export function createBridge(invoke: (name: ChannelName, payload: unknown) => Promise<unknown>): Bridge {
  return Object.fromEntries(channelNames.map((name) => [name, (payload?: unknown) => invoke(name, payload)])) as Bridge
}

/** Registers every handler under its IPC channel; `handle` is `ipcMain.handle` in the app. */
export function registerHandlers(
  handlers: BridgeHandlers,
  handle: (ipcName: string, listener: (payload: unknown) => unknown) => void
): void {
  for (const name of channelNames) {
    const handler = handlers[name] as (payload: unknown) => unknown
    handle(ipcChannel(name), (payload) => handler(payload))
  }
}
