/**
 * The one typed bridge between the renderer and the main process (CODING_STANDARDS, Boundaries 4).
 *
 * Every channel is declared once, in `channels`, with its payload and result types. The preload
 * exposes it as `window.specwright` and main registers its handlers from the same map, so adding a
 * channel means adding one line here and one handler in `main/handlers.ts`; the preload, the
 * renderer and the fake bridge pick it up from the types.
 *
 * A handler's failure crosses as a value and is thrown again on the renderer's side as a
 * `BridgeError` carrying the original message and tag, so a screen shows the reason as written
 * (Electron's own rejection would prefix it with the IPC plumbing). Events go the other way, from
 * main to a window, each declared once in `events`.
 */

import type {
  FinishReason,
  Gate,
  Inclusion,
  InclusionItem,
  InclusionRole,
  LiveRun,
  OutputBlock,
  RoleEstimate,
  RoundPlan,
  RunEvent,
  TicketState
} from "@specwright/core"

/** Run events, output blocks, round plans and live runs cross with core's types: one shape everywhere (CODING_STANDARDS, Boundaries 5). */
export type { Inclusion, InclusionRole, LiveRun, OutputBlock, RoleEstimate, RoundPlan, RunEvent }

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

/** The answers to onboarding's questions so far (the engine's `QuestionAnswers`); a key is absent until answered. */
export interface QuestionAnswers {
  readonly source?: "local" | "github"
  readonly pr?: "github" | "none"
  readonly base?: string
  readonly adr?: string
  readonly glossary?: string
}

/** Who gives tickets `ready-for-agent` (the engine's `ReadyBy`). */
export type ReadyBy = "human"

/** A role an agent plays in a build (the engine's `AgentRole`). */
export type AgentRole = "implementer" | "reviewer" | "fixer"

/** What "Skip, use defaults" settles and Settings → Project changes (the engine's `SettledAnswers`). */
export interface SettledAnswers {
  readonly maxParallel?: number
  readonly readyBy?: ReadyBy
  readonly models?: Partial<Record<AgentRole, string>>
}

/** Everything onboarding and Settings → Project write to `project.yaml` (the engine's `OnboardingAnswers`). */
export interface OnboardingAnswers extends QuestionAnswers, SettledAnswers {}

/**
 * A question `project.yaml` answers; an account (GitHub, Claude for builds), which the user's stored
 * credentials answer; the sandbox, which its built image answers; or a git prerequisite (a
 * repository, an identity), which meeting it answers.
 */
export type QuestionId = keyof QuestionAnswers | "github" | "claude" | "sandbox" | "git" | "identity"

/** What a lane needs from git that the folder lacks (the engine's `Prerequisite`). */
export type Prerequisite = "git" | "identity" | "commits"

/** The container runtime a project's sandbox runs on (`project.yaml`'s `sandbox`). */
export type SandboxRuntime = "docker" | "podman"

/** The image for the current Dockerfile: built; only an earlier Dockerfile's image exists (stale); or none of the project (the engine's `ImageState`). */
export type ImageState = "built" | "stale" | "missing"

/** The configured sandbox on this machine (the engine's `SandboxStatus`). */
export type SandboxStatus =
  | { readonly runtime: SandboxRuntime; readonly state: "notInstalled" }
  | { readonly runtime: SandboxRuntime; readonly state: "notRunning" }
  | { readonly runtime: SandboxRuntime; readonly state: "running"; readonly image: { readonly tag: string; readonly state: ImageState } }

/** The image built, by its tag, or why not (the engine's `ImageBuilt`). */
export type ImageBuilt = { readonly ok: true; readonly image: string } | { readonly ok: false; readonly reason: string }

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
  | { readonly kind: "subscription" }
  | { readonly kind: "deviceFlow" }
  | { readonly kind: "ghInstalled" }
  | { readonly kind: "sandbox"; readonly status: SandboxStatus }
  | { readonly kind: "noGit" }
  | { readonly kind: "identity"; readonly name?: string; readonly email?: string }

/** The questions `project.yaml` does not answer: an account, the sandbox, or a git prerequisite. */
export type MachineQuestionId = "github" | "claude" | "sandbox" | "git" | "identity"

/** True for a question this machine or the repository's git state answers, not a value in `project.yaml`. */
export function isMachineQuestion(id: QuestionId): id is MachineQuestionId {
  return id === "github" || id === "claude" || id === "sandbox" || id === "git" || id === "identity"
}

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

/** Settings → Project (the engine's `ProjectSettingsView`): the project's questions and the settled values in effect. */
export interface ProjectSettingsView {
  readonly questions: readonly Question[]
  readonly settled: {
    readonly maxParallel: number
    readonly readyBy: ReadyBy
    readonly models: Readonly<Record<AgentRole, string>>
  }
  readonly models: readonly string[]
  readonly readyBy: readonly ReadyBy[]
}

/** Why Settings → Project did not read or save (the engine's `SettingsRefusal`); the renderer words it from its locale file. */
export type SettingsRefusal = "notSetUp" | "openQuestions" | "parallelLimit"

export type SettingsResult =
  | { readonly ok: true; readonly view: ProjectSettingsView }
  | { readonly ok: false; readonly refusal: SettingsRefusal }

/** A change made in Settings → Project: only the fields it changes. */
export interface ProjectSettingsChange {
  /** The project's folder. */
  readonly project: string
  readonly change: OnboardingAnswers
}

/** A spec as the Overview lists it (the engine's `SpecSummary`). */
export interface SpecSummary {
  readonly number: number
  readonly title: string
  readonly open: boolean
  /** How many tickets the spec has, open or closed. */
  readonly tickets: number
  /** The lane its run takes (ADR 0002); absent while two branches claim it (the engine's `OverviewSpec`). */
  readonly lane?: string
}

/** What a tab shows within its project (the engine's `Tab`): a spec by its number, a spec's run (`run`, #52) by the spec's number, a session by its id, or onboarding (`ref` empty). */
export interface Tab {
  readonly kind: "spec" | "run" | "session" | "onboarding"
  readonly ref: string
}

/** A project's open tabs in order, and the active one if any (the engine's `ProjectTabs`). */
export interface ProjectTabs {
  readonly tabs: readonly Tab[]
  readonly active?: Tab
}

/** What a project's Overview shows (the engine's `Overview`). */
export interface ProjectOverview {
  readonly source: "local" | "github"
  readonly base: string
  readonly specs: readonly SpecSummary[]
}

/**
 * A fresh overview the engine pushed after its tracker changed, or why it couldn't read one: the
 * engine's own reason, or that its process exited (main sends the code, the renderer words it).
 */
export type OverviewUpdate =
  | { readonly ok: true; readonly overview: ProjectOverview }
  | { readonly ok: false; readonly reason: string; readonly tag?: string }
  | { readonly ok: false; readonly kind: "engineExited"; readonly code: number }

/** Whose credential: the Claude build credential, or the GitHub account. */
export type CredentialKind = "claude" | "github"

/**
 * A stored credential as the renderer may see it (the engine's `CredentialSummary`): what names it,
 * never the secret. Main seals the secret with `safeStorage` and decrypts it only for an engine's `start`.
 */
export interface CredentialSummary {
  readonly kind: CredentialKind
  /** For Claude, `oauthToken` or `apiKey`; for GitHub, the login. */
  readonly label: string
  readonly lastFour: string
  /** For GitHub, the account's avatar URL. */
  readonly avatar?: string
  /** GitHub answered 401 to the token: the account shows "Reconnect needed" until it is replaced. */
  readonly reconnect?: true
}

/** Why a pasted credential was not stored; the renderer words it from its locale file. */
export type CredentialRefusal = "empty" | "spaces" | "keychain" | "storage"

export type SaveCredentialResult =
  | { readonly ok: true; readonly summary: CredentialSummary }
  | { readonly ok: false; readonly refusal: CredentialRefusal }

/** Why GitHub was not connected (the engine's `GitHubRefusal`); the renderer words it from its locale file. */
export type GitHubRefusal =
  | { readonly kind: "expired" }
  | { readonly kind: "denied" }
  | { readonly kind: "noGh" }
  | { readonly kind: "ghNotLoggedIn" }
  | { readonly kind: "missingScope"; readonly scopes: readonly string[] }
  | { readonly kind: "unauthorized" }
  | { readonly kind: "keychain" }
  | { readonly kind: "failed"; readonly reason: string }

/** The device flow's code to show, typed by the user at `verificationUri` within `expiresIn` seconds. */
export interface DeviceCode {
  readonly userCode: string
  readonly verificationUri: string
  readonly expiresIn: number
}

export type DeviceCodeResult = { readonly ok: true; readonly code: DeviceCode } | { readonly ok: false; readonly refusal: GitHubRefusal }

/** The GitHub account connected, or why not. */
export type ConnectGitHubResult =
  | { readonly ok: true; readonly summary: CredentialSummary }
  | { readonly ok: false; readonly refusal: GitHubRefusal }

/** The GitHub OAuth App client id the device flow uses, and whether the user replaced the shipped one. */
export interface GitHubClientId {
  readonly value: string
  readonly custom: boolean
}

/** A run that started, or why the engine refused to start one (the engine's `Started`). */
export type Started = { readonly ok: true; readonly run: string } | { readonly ok: false; readonly reason: string }

/** The size of the terminal pane, in character cells. */
export interface TerminalSize {
  readonly cols: number
  readonly rows: number
}

/**
 * A shell of the terminal panel (the engine's `ShellView`): its tab number and recent output, up to
 * `end` characters sent in all (#65), and the command Specwright typed on its input line (#68).
 */
export interface ShellView {
  readonly id: string
  readonly number: number
  readonly output: string
  readonly end: number
  readonly prepared?: string
}

/** What ⌘I attaches of a shell (the engine's `ShellOutput`, #66): its last command's output, else its last 200 lines. */
export type ShellOutput =
  | { readonly source: "command"; readonly command: string; readonly exitCode?: number; readonly text: string }
  | { readonly source: "lines"; readonly text: string }

/** Output of a shell of the panel, with how much it has sent in all, or that it exited (the engine's `TerminalEvent`). */
export type ShellEvent =
  | { readonly kind: "output"; readonly shell: string; readonly data: string; readonly end: number }
  | { readonly kind: "exit"; readonly shell: string; readonly code: number }

/** Which agents the machine has: whether `claude` is on the PATH. */
export interface AgentAvailability {
  readonly claude: boolean
}

/** How often the agent asks before a tool runs, per session (the engine's `PermissionMode`). */
export type PermissionMode = "default" | "acceptEdits" | "plan"

/** The human's answer to an approval card (the engine's `ApprovalAnswer`). */
export type ApprovalAnswer = "once" | "session" | "deny"

/** A ticket taken over (the engine's `TakeOver`, #64): its branch, its worktree and its session's first context. */
export interface TakeOver {
  readonly ticket: number
  readonly branch: string
  readonly worktree: string
  readonly context: string
}

/** A chat session as stored (the engine's `SessionRecord`). */
export interface SessionRecord {
  readonly id: string
  readonly project: string | null
  /** Empty until the first message names it. */
  readonly title: string
  readonly model?: string
  readonly permissionMode: PermissionMode
  readonly sdkSessionId?: string
  readonly created: string
  readonly updated: string
  readonly takeoverTicket?: number
}

/**
 * What a context chip points at (the engine's `Chip`): a spec or ticket, an ADR by its path, the
 * glossary, terminal output, or a Library item inclusion attached (#77).
 */
export type Chip =
  | { readonly kind: "spec"; readonly number: number }
  | { readonly kind: "ticket"; readonly number: number }
  | { readonly kind: "adr"; readonly path: string }
  | { readonly kind: "glossary" }
  | { readonly kind: "knowledge"; readonly scope: "project" | "global"; readonly path: string }
  | {
      readonly kind: "terminal"
      readonly label: string
      readonly text: string
      readonly command?: string
      readonly exitCode?: number
    }

/** What the composer offers to attach (the engine's `ChipChoices`). */
export interface ChipChoices {
  readonly specs: readonly {
    readonly number: number
    readonly title: string
    /** Each with the lane's state (#59): the chat sidebar draws its spec tree from this read too. */
    readonly tickets: readonly { readonly number: number; readonly title: string; readonly state: TicketState }[]
  }[]
  readonly adrs: readonly string[]
  readonly glossary?: string
}

/** A skill or command the "/" menu offers (the engine's `SlashCommand`). */
export interface SlashCommand {
  readonly name: string
  readonly description: string
  readonly source: "project" | "user"
}

/** One block a session shows (the engine's `SessionBlock`). */
export type SessionBlock =
  /** `auto`: inclusion attached it because the message or its chips mention it (#77). */
  | { readonly kind: "attachment"; readonly chip: Chip; readonly label: string; readonly content: string; readonly auto?: true }
  | { readonly kind: "user"; readonly text: string }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "tool-call"; readonly id: string; readonly name: string; readonly input: string }
  | { readonly kind: "tool-result"; readonly id: string; readonly output: string; readonly isError: boolean }
  | { readonly kind: "artifact"; readonly id: string; readonly path: string; readonly before: string | null }
  | { readonly kind: "artifact-decision"; readonly id: string; readonly decision: ArtifactDecision }
  | { readonly kind: "proposal"; readonly id: string; readonly proposal: Proposal }
  | {
      readonly kind: "proposal-decision"
      readonly id: string
      readonly decision: ArtifactDecision
      readonly numbers?: readonly number[]
    }
  | { readonly kind: "approval-request"; readonly id: string; readonly name: string; readonly input: string }
  | { readonly kind: "approval"; readonly id: string; readonly answer: ApprovalAnswer | "cancelled" }
  | { readonly kind: "turn-end"; readonly reason: "done" | "interrupted" | "error"; readonly message?: string }

/** A ticket of a `propose_tickets` call (the engine's `ProposedTicket`): blockers that exist, and others of the proposal by place, from 1. */
export interface ProposedTicket {
  readonly title: string
  readonly body: string
  readonly blockedBy: readonly number[]
  readonly blockedByProposed: readonly number[]
  readonly warnings: readonly string[]
}

/** A spec, tickets or an edit the agent proposed through a tracker tool (the engine's `Proposal`). */
export type Proposal =
  | { readonly kind: "spec"; readonly title: string; readonly body: string }
  | {
      readonly kind: "edit"
      readonly number: number
      readonly title: string
      readonly before: string
      readonly body: string
      readonly hash: string
    }
  | { readonly kind: "tickets"; readonly spec: number; readonly specTitle: string; readonly tickets: readonly ProposedTicket[] }

/** A proposal published, refused as changed meanwhile, or failed and rolled back (the engine's `PublishResult`). */
export type PublishResult =
  | { readonly ok: true; readonly numbers: readonly number[] }
  | { readonly ok: false; readonly conflict: { readonly theirs: string; readonly hash: string } }
  | { readonly ok: false; readonly failure: PublishFailure }

/** Why tickets weren't published, as facts (the engine's `PublishFailure`). */
export type PublishFailure =
  | { readonly kind: "cycle" }
  | {
      readonly kind: "create"
      readonly title: string
      readonly error: string
      readonly takenBack: readonly number[]
      readonly left: readonly number[]
    }

/** What the human made of an artifact card (the engine's `ArtifactDecision`). */
export type ArtifactDecision = "accepted" | "discarded"

/** An artifact card's file as the turn found it and as it is now, `null` when absent (the engine's `ArtifactView`). */
export interface ArtifactView {
  readonly id: string
  readonly path: string
  readonly before: string | null
  readonly after: string | null
  readonly decision?: ArtifactDecision
}

/** What a problem's click opens (the engine's `ProblemTarget`): a project file, a spec or ticket, or a gate's output in a run. */
export type ProblemTarget =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "item"; readonly number: number }
  | { readonly kind: "gate"; readonly spec: number; readonly run: string; readonly ticket?: number }
  | { readonly kind: "library" }

/** One entry of the Problems tab (the engine's `Problem`, #67), with where it came from and what a click opens. */
export type Problem =
  | {
      readonly source: "tracker"
      readonly level: "error" | "warning"
      readonly kind: string
      readonly target: ProblemTarget
    }
  | {
      readonly source: "touches"
      readonly level: "warning"
      readonly ticket: number
      readonly warning: {
        readonly kind: "runs-alone" | "new-key" | "ignored-key"
        readonly key: string | undefined
        readonly suggestion: string | undefined
      }
      readonly target: ProblemTarget
    }
  | { readonly source: "placeholder"; readonly level: "warning"; readonly name: string; readonly target: ProblemTarget }
  | {
      readonly source: "gate"
      readonly level: "error"
      readonly spec: number
      readonly lane: string
      readonly gate: Gate
      readonly at: string
      readonly ticket?: number
      readonly target: ProblemTarget
    }
  | {
      readonly source: "inclusion"
      readonly level: "warning"
      readonly kind: "missing-global"
      /** The global item's name, its path under `~/.specwright/`. */
      readonly name: string
      readonly target: ProblemTarget
    }
  | {
      readonly source: "inclusion"
      readonly level: "warning"
      /** `roles-drift`: `.specwright/roles.md` differs from what the settings render (#79), fixed by Regenerate. */
      readonly kind: "invalid-yaml" | "roles-drift"
      readonly target: ProblemTarget
    }
  | {
      readonly source: "inclusion"
      readonly level: "warning"
      readonly kind: "tokens"
      readonly role: InclusionRole
      readonly tokens: number
      readonly target: ProblemTarget
    }

/** A project file the artifact panel previews (the engine's `ProjectFile`): its path relative to the root, and its text. */
export interface ProjectFile {
  readonly path: string
  readonly content: string
}

/** Whose a Library item is: the project's (shared with the team) or the user's, across projects (#71). */
export type LibraryScope = "project" | "global"

/** A knowledge document in the Library (the engine's `KnowledgeItem`, #71). */
export interface KnowledgeItem {
  readonly scope: LibraryScope
  readonly kind: "adr" | "glossary" | "doc"
  /** Relative to the project root, or to the global knowledge folder for a global item. */
  readonly path: string
  readonly title: string
}

/** The Library's knowledge and where the engine looked for it (the engine's `KnowledgeList`, #71). */
export interface KnowledgeList {
  readonly items: readonly KnowledgeItem[]
  readonly looked: {
    readonly adr: { readonly path: string; readonly found: boolean }
    readonly glossary: { readonly path: string; readonly found: boolean }
    readonly knowledge: { readonly paths: readonly string[]; readonly found: boolean }
    readonly global: string
  }
}

/** Where a rule's file is: the project, the user's home, or the engine's default prompts (the engine's `RuleScope`, #72). */
export type RuleScope = LibraryScope | "engine"

/** A build prompt the engine ships and a project may customize (ADR 0004). */
export type BuildPrompt = "implementer" | "reviewer" | "fixer" | "rules"

/**
 * A rule in the Library (the engine's `RuleItem`, #72): `claude` is always loaded by Claude Code,
 * `agent` is an agent rule, `build` a build prompt, Default (engine) or Customized.
 */
export type RuleItem =
  | { readonly group: "claude" | "agent"; readonly scope: LibraryScope; readonly path: string; readonly title: string }
  | {
      readonly group: "build"
      readonly prompt: BuildPrompt
      readonly state: "default" | "customized"
      readonly scope: "engine" | "project"
      readonly path: string
      /** A customized copy whose header names an older default (#74): "The default changed since you customized". */
      readonly defaultChanged: boolean
    }

/** A customized build prompt beside the engine's current default, neither with the customize header (#74). */
export interface PromptComparison {
  readonly default: string
  readonly customized: string
}

export type SkillScope = LibraryScope | "plugin"

/** A skill or slash command in the Library (the engine's `SkillItem`, #72); a plugin's is read-only. */
export interface SkillItem {
  readonly scope: SkillScope
  readonly kind: "skill" | "command"
  readonly name: string
  readonly plugin?: string
  readonly path: string
  readonly description?: string
  readonly readOnly: boolean
}

/** The Library tabs whose items have an inclusion (the engine's `InclusionTab`, #75). */
export type InclusionTab = "knowledge" | "rules"

/** An item's inclusion as the Library lists it (the engine's `InclusionEntry`); `path` as its tab lists it. */
export interface InclusionEntry {
  readonly tab: InclusionTab
  readonly scope: LibraryScope
  readonly path: string
  readonly inclusion: Inclusion
}

/** A document or agent rule with its inclusion and content (the engine's `IncludedItem`), what chat sessions are given (#77). */
export interface IncludedItem extends InclusionItem {
  readonly where: string
  readonly content: string
}

/** A skill's inclusion as the Skills tab lists it (the engine's `SkillInclusionEntry`, #78): a switch (`never` is off) and roles. */
export interface SkillInclusionEntry {
  readonly scope: SkillScope
  readonly path: string
  readonly inclusion: Inclusion
}

/** Every document's and agent rule's inclusion and each role's Always tokens (the engine's `InclusionView`, #75). */
export interface InclusionView {
  readonly items: readonly InclusionEntry[]
  readonly estimate: Readonly<Record<InclusionRole, RoleEstimate>>
}

/** The roles map's state (the engine's `RolesMapStatus`, #79): drifted from the settings, and imported from `CLAUDE.md`. */
export interface RolesMapStatus {
  readonly drifted: boolean
  readonly imported: boolean
}

/** A spec or ticket citing an ADR (core's `Citation`). */
export interface Citation {
  readonly number: number
  readonly kind: "spec" | "ticket"
  readonly title: string
}

/** A knowledge document's text, and an ADR's status (only when stated), Cited by and glossary terms (the engine's `KnowledgeDocument`, #71). */
export interface KnowledgeDocument {
  readonly content: string
  /** The content's hash at this read; Save is checked against it (#73). */
  readonly hash: string
  readonly adr?: {
    readonly status?: string
    readonly citedBy: { readonly ok: true; readonly items: readonly Citation[] } | { readonly ok: false; readonly reason: string }
    readonly terms: readonly string[]
  }
}

/** The Library tabs whose items can be edited (the engine's `EditableTab`, #73). */
export type EditableTab = "knowledge" | "rules"

/** What the Library's "New" creates (the engine's `NewKind`, #73). */
export type NewKind = "doc" | "rule"

/** A document or rule as its tab lists it (the engine's `DocumentRef`, #73). */
export interface DocumentRef {
  readonly tab: EditableTab
  readonly scope: LibraryScope
  readonly path: string
}

/** A spec or ticket as the artifact panel edits it, with the hash to save against (the engine's `ItemView`). */
export interface ItemView {
  readonly number: number
  readonly title: string
  readonly body: string
  readonly hash: string
}

/** Saved, with the next hash; or refused because it changed meanwhile, with theirs (the engine's `SaveItemResult`). */
export type SaveItemResult =
  | { readonly ok: true; readonly hash: string }
  | { readonly ok: false; readonly theirs: string; readonly hash: string }

/** An artifact card in a session. */
export interface ArtifactRequest {
  readonly session: string
  readonly id: string
}

/** A block as stored, in its session's order (the engine's `SessionEvent`). */
export interface SessionEvent {
  readonly session: string
  readonly seq: number
  readonly at: string
  readonly block: SessionBlock
}

/** Whether a session is in a turn, and the messages waiting for it to end (the engine's `SessionStatus`). */
export interface SessionStatus {
  readonly working: boolean
  readonly queued: readonly string[]
}

/** A session with what it has shown so far and its status: what the Chat screen draws. */
export interface SessionView {
  readonly session: SessionRecord
  readonly events: readonly SessionEvent[]
  readonly status: SessionStatus
}

/** A session in a project's list, with its status for the working indicator. */
export interface SessionListItem {
  readonly session: SessionRecord
  readonly status: SessionStatus
}

/** The id of the Claude Code agent, as the engine records it on a session (`CLAUDE_CODE`). */
export const CLAUDE_CODE_AGENT = "claude-code"

/** The Sessions screen's filters (the engine's `SessionScope`, #81): All projects, This project, No project, Skills. */
export type SessionScope = "all" | "project" | "none" | "skills"

/** The facets chosen on the Sessions screen (the engine's `SessionFacetChoice`); a spec is its project's. */
export interface SessionFacetChoice {
  readonly project?: string | null
  readonly spec?: { readonly project: string | null; readonly number: number }
  readonly agent?: string
  readonly skill?: string
}

/** What the Sessions screen asks for (the engine's `SessionHistoryQuery`): `project` is the window's, `null` without one. */
export interface SessionHistoryQuery {
  readonly scope: SessionScope
  readonly project: string | null
  readonly facets?: SessionFacetChoice
  /** Words to find in what was said or in titles (#82); blank finds every session. */
  readonly search?: string
}

/** A piece of a search hit's snippet (the engine's `SnippetPart`); `match` for the words found. */
export interface SnippetPart {
  readonly text: string
  readonly match: boolean
}

/** Where a search found a session (the engine's `SearchHit`): its block's `seq`, none for its title. */
export interface SearchHit {
  readonly seq?: number
  readonly snippet: readonly SnippetPart[]
}

/** A session to open in its window, at its block `seq` when a search hit names one (#82). */
export interface SessionToOpen {
  readonly session: string
  readonly seq?: number
}

/** A session as the Sessions screen's card shows it (the engine's `SessionSummary`). */
export interface SessionSummary {
  readonly session: SessionRecord
  /** `claude-code` for every session until another agent ships. */
  readonly agent: string
  /** The spec of its latest spec ref. */
  readonly spec?: number
  /** The last line of its last message; empty when it has none. */
  readonly lastLine: string
  /** Where the search found it, when the query searched. */
  readonly hit?: SearchHit
}

/** Why a session was not deleted (the engine's `DeleteRefusal`, #83): it is in a turn, or its take-over worktree for `ticket` exists. */
export type SessionDeleteRefusal =
  | { readonly session: string; readonly reason: "turn" }
  | { readonly session: string; readonly reason: "takeover"; readonly ticket: number }

/** The sessions deleted and those refused (the engine's `DeleteResult`, #83). */
export interface SessionDeleteResult {
  readonly deleted: readonly string[]
  readonly refused: readonly SessionDeleteRefusal[]
}

/** The Sessions screen's list, newest first, and each facet's counts (the engine's `SessionHistory`). */
export interface SessionHistory {
  readonly sessions: readonly SessionSummary[]
  readonly facets: {
    readonly projects: readonly { readonly project: string | null; readonly count: number }[]
    readonly specs: readonly { readonly project: string | null; readonly number: number; readonly count: number }[]
    readonly agents: readonly { readonly agent: string; readonly count: number }[]
    readonly skills: readonly { readonly name: string; readonly count: number }[]
  }
}

/** A change in a session the chat pushes (the engine's `ChatUpdate`). */
export type ChatUpdate =
  | { readonly kind: "event"; readonly event: SessionEvent }
  | { readonly kind: "status"; readonly session: string; readonly status: SessionStatus }
  | { readonly kind: "session"; readonly session: SessionRecord }
  /** A session without a project was moved into the project it now names (#63). */
  | { readonly kind: "moved"; readonly session: SessionRecord }
  | { readonly kind: "artifact"; readonly session: string; readonly id: string; readonly path: string }

/** The id of the session a chat update is about. */
export const sessionOf = (update: ChatUpdate): string =>
  update.kind === "event" ? update.event.session : update.kind === "session" || update.kind === "moved" ? update.session.id : update.session

/** A run's news as a notification (#56): an OS notification, or a toast while the project's window is focused. */
export interface RunNotification {
  readonly project: string
  /** The lane's spec: a click opens its Build tab. */
  readonly spec: number
  readonly title: string
  readonly body: string
}

/** A run's events (in the order written) and output blocks (in `seq` order), as its log folder holds them (the engine's `RunHistory`). */
export interface RunHistory {
  readonly events: readonly RunEvent[]
  readonly blocks: readonly OutputBlock[]
}

/** One of a lane's runs, as its folder tells it (the engine's `RunSummary`); `end` and `reason` are absent without a `run.finish`. */
export interface RunSummary {
  readonly run: string
  readonly start: string
  readonly end?: string
  readonly reason?: FinishReason
  readonly message?: string
  readonly merged: readonly number[]
  readonly failed: readonly number[]
}

/** A lane by its spec in a project's folder. */
export interface LaneRequest {
  readonly project: string
  readonly spec: number
}

/** A run of a project, by its id. */
export interface RunRequest {
  readonly project: string
  readonly run: string
}

export interface StartRequest {
  /** The project's folder. */
  readonly project: string
  readonly spec: number
  /** "Notify me when the run ends or a ticket fails" (#54), stored with the run on its `run.start`; on when absent. */
  readonly notify?: boolean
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
  applyOnboarding: channel<OnboardingRequest, undefined>(),
  /** "Initialize git": `git init` in the project's folder, on the chosen base branch. */
  initializeGit: channel<{ readonly project: string; readonly base: string }, undefined>(),
  /** Sets `user.name` and `user.email` in the project's repository config. */
  setGitIdentity: channel<{ readonly project: string; readonly name: string; readonly email: string }, undefined>(),
  /** What the project's folder lacks from git before a lane can build: a repository, an identity, a first commit. */
  gitPrerequisites: channel<string, readonly Prerequisite[]>(),
  /** "Create initial commit": commits everything not ignored, the onboarding files included. */
  createInitialCommit: channel<string, undefined>(),
  /** Settings → Project of a set-up project: the questions onboarding asks and the values it settled. */
  projectSettings: channel<string, SettingsResult>(),
  /**
   * Writes a change to `project.yaml` through onboarding's plan, keeping unknown keys and comments;
   * nothing is committed. A saved change restarts the project's engine so it reads the new config.
   */
  saveProjectSettings: channel<ProjectSettingsChange, SettingsResult>(),
  /** The source, base and specs of the project at a folder, read by its engine. */
  overview: channel<string, ProjectOverview>(),
  /** Asks the project's engine to check its tracker for changes now (window focus). */
  refresh: channel<string, undefined>(),
  /** Pauses the project engine's polling (its window is hidden) until `resumePolling`. */
  pausePolling: channel<string, undefined>(),
  resumePolling: channel<string, undefined>(),
  /** The project's open tabs and the active one, as last saved. */
  tabs: channel<string, ProjectTabs>(),
  /** Replaces the project's saved tabs, so reopening the project restores them. */
  saveTabs: channel<{ readonly project: string; readonly tabs: ProjectTabs }, undefined>(),
  /** The user's stored credentials, global to every project: kind, label and last four only. */
  credentials: channel<undefined, readonly CredentialSummary[]>(),
  /** Stores a pasted Claude token or API key, sealed by the keychain, replacing the one before. */
  saveClaudeCredential: channel<string, SaveCredentialResult>(),
  removeCredential: channel<CredentialKind, undefined>(),
  /** Starts GitHub's device flow, ending one in progress: the code to show. */
  githubDeviceCode: channel<undefined, DeviceCodeResult>(),
  /** Copies the requested code to the clipboard and opens GitHub's verification page in the browser. */
  githubDeviceOpen: channel<undefined, undefined>(),
  /** Waits until the user approves the requested code, then stores the account; or why not. */
  githubDeviceWait: channel<undefined, ConnectGitHubResult>(),
  /** Stops waiting for the requested code. */
  githubDeviceCancel: channel<undefined, undefined>(),
  /** Whether `gh` is installed, so "Use existing gh login" is offered. */
  githubGhAvailable: channel<undefined, boolean>(),
  /** Stores `gh auth token` as the GitHub account, once verified to carry the `repo` scope. */
  githubImportGh: channel<undefined, ConnectGitHubResult>(),
  githubClientId: channel<undefined, GitHubClientId>(),
  /** Replaces the OAuth App client id; blank puts back the shipped one. */
  saveGithubClientId: channel<string, GitHubClientId>(),
  /**
   * Runs `claude setup-token` in the project window's terminal, ending the one before. Its output
   * comes back as `terminalOutput`; a token in it is stored by main and reported as `claudeCaptured`.
   */
  setupTokenStart: channel<{ readonly project: string; readonly size: TerminalSize }, undefined>(),
  /** Keys typed in the terminal. */
  terminalInput: channel<{ readonly project: string; readonly data: string }, undefined>(),
  /** The terminal panel's open shells of the project, with their recent output (#65). */
  shells: channel<string, readonly ShellView[]>(),
  /**
   * Starts a shell in the project's root; its output comes back as `shellEvent`. A `prepared`
   * command is typed on its input line without a newline, never run (#68); one with a line break is refused.
   */
  shellOpen: channel<{ readonly project: string; readonly size: TerminalSize; readonly prepared?: string }, ShellView>(),
  /** Keys typed in a shell of the panel. */
  shellInput: channel<{ readonly shell: string; readonly data: string }, undefined>(),
  shellResize: channel<{ readonly shell: string; readonly size: TerminalSize }, undefined>(),
  shellClose: channel<string, undefined>(),
  /** What ⌘I attaches of a shell when nothing is selected (#66); `undefined` when it has shown nothing. */
  shellOutput: channel<string, ShellOutput | undefined>(),
  /**
   * The project's sandbox: its runtime installed, running, and holding the current Dockerfile's
   * image; `answers` are onboarding's so far, which may name the image's repo.
   */
  sandboxStatus: channel<OnboardingRequest, SandboxStatus>(),
  /** "Start Docker": opens Docker Desktop, or starts the Podman machine; the caller checks again. */
  startSandbox: channel<SandboxRuntime, undefined>(),
  /** "Download": opens the runtime vendor's download page in the browser. */
  openSandboxDownload: channel<SandboxRuntime, undefined>(),
  /** Builds the image for the current Dockerfile; its output comes back as `imageOutput`. */
  buildImage: channel<OnboardingRequest, ImageBuilt>(),
  /** Whether the agents Specwright drives are installed. */
  agents: channel<undefined, AgentAvailability>(),
  /** Starts a run on the spec; main hands the project's engine the credentials, decrypted only then. */
  start: channel<StartRequest, Started>(),
  /** The project's chat sessions (`null`: those without a project), most recently updated first, each with its status. */
  chatSessions: channel<string | null, readonly SessionListItem[]>(),
  /** The Sessions screen (#81): every session a filter and facets leave, newest first, and the facets' counts. */
  sessionHistory: channel<SessionHistoryQuery, SessionHistory>(),
  /**
   * Deletes sessions (#83): their history, the agent's transcript and a scratch session's folder,
   * never files written into a project. One in a turn or with a take-over worktree is refused and kept.
   */
  deleteSessions: channel<readonly string[], SessionDeleteResult>(),
  /** Writes a session as one Markdown file at `path`, chosen through `chooseSavePath` (#83). */
  exportSession: channel<{ readonly session: string; readonly path: string }, undefined>(),
  /**
   * Opens a session in its own window (#81): its project's, opened or focused, or the window without
   * a project; the window opens it in a `session` tab (or its pane) as `openSession` or as it loads.
   */
  openSession: channel<SessionToOpen, undefined>(),
  /** The session an `openSession` left for this window (its project's folder, `null` without one) as it opens, taken once. */
  takeSessionToOpen: channel<string | null, SessionToOpen | null>(),
  /** A session with its stored blocks and status; fails for an unknown id. */
  chatSession: channel<string, SessionView>(),
  /** Starts a new session in the project, untitled until its first message, on `model` or else the agent picker's (#59). */
  chatCreate: channel<{ readonly project: string | null; readonly model?: string }, SessionRecord>(),
  /** Asks for a folder; `null` when the dialog is cancelled. */
  chooseFolder: channel<undefined, string | null>(),
  /**
   * "Make a project from this session" (#63): holds the session's move into `folder` and opens the
   * folder's window, which runs onboarding (`startOnboarding`) and then finishes the move.
   */
  chatStartMove: channel<{ readonly session: string; readonly folder: string }, undefined>(),
  /** The session whose move into the project waits for its window, if any (#63). */
  chatPendingMove: channel<string, string | null>(),
  /** The session's files the project already has with other content, relative to it (#63). */
  chatMoveClashes: channel<{ readonly session: string; readonly folder: string }, readonly string[]>(),
  /** Moves the session into the project: its files (a clash replaced only when in `replace`), its transcript and its project (#63). */
  chatMove: channel<{ readonly session: string; readonly folder: string; readonly replace: readonly string[] }, SessionRecord>(),
  /** Starts a take-over's session in its worktree, its first message `text` with the take-over's `context` attached as `label` (#64). */
  chatStartTakeOver: channel<
    {
      readonly project: string
      readonly ticket: number
      /** The ticket's spec, recorded as what the session touched (#81). */
      readonly spec?: number
      readonly label: string
      readonly context: string
      readonly text: string
    },
    SessionRecord
  >(),
  /** Asks a take-over session's agent for a commit message, in a turn; empty when it gave none (#64). */
  chatProposeCommit: channel<string, string>(),
  /** Ends a session's take-over once its worktree is handed back or discarded: it goes on at the project root (#64). */
  chatEndTakeOver: channel<string, SessionRecord>(),
  /** Sends a message, or queues it while the session's turn is on. */
  chatSend: channel<{ readonly session: string; readonly text: string; readonly chips?: readonly Chip[] }, undefined>(),
  /** The skills and commands the session's agent loads, for the "/" menu. */
  chatCommands: channel<string, readonly SlashCommand[]>(),
  /** The skills and commands a new session in the project (`null`: none) loads, for the command palette (#84). */
  projectCommands: channel<string | null, readonly SlashCommand[]>(),
  /** What a message in the project can carry as chips: its specs with their tickets, ADRs and glossary. */
  chipChoices: channel<string, ChipChoices>(),
  /** Stops the session's turn. */
  chatInterrupt: channel<string, undefined>(),
  chatRename: channel<{ readonly session: string; readonly title: string }, SessionRecord>(),
  /** Answers the session's approval card for a tool call (#58). */
  chatApprove: channel<{ readonly session: string; readonly id: string; readonly answer: ApprovalAnswer }, undefined>(),
  /** Stores the session's permission mode and sets it on its live agent (#58). */
  chatSetMode: channel<{ readonly session: string; readonly mode: PermissionMode }, SessionRecord>(),
  /** The model a new session starts on, as the agent picker chose it (#59). */
  chatModel: channel<undefined, string>(),
  /** The agent picker: chooses the model new sessions start on (#59); sessions already made keep theirs. */
  chatSetDefaultModel: channel<string, string>(),
  /** Stores a session's own model and sets it on its live agent (#59). */
  chatSetModel: channel<{ readonly session: string; readonly model: string }, SessionRecord>(),
  /** An artifact card's file now, against the snapshot taken before the turn's first edit of it. */
  chatArtifact: channel<ArtifactRequest, ArtifactView>(),
  /** Keeps an artifact card's file as it is; nothing changes on disk. */
  chatAccept: channel<ArtifactRequest, undefined>(),
  /** Restores an artifact card's file from its snapshot, or deletes it when the turn created it. */
  chatDiscard: channel<ArtifactRequest, undefined>(),
  /** Writes an artifact card's file with the artifact panel's text. */
  chatSaveFile: channel<ArtifactRequest & { readonly content: string }, undefined>(),
  /** Publishes a proposal card through the project's tracker; an edit against `hash` to overwrite after a conflict (#62). */
  chatAcceptProposal: channel<ArtifactRequest & { readonly hash?: string }, PublishResult>(),
  /** Drops a proposal card, writing nothing (#62). */
  chatDiscardProposal: channel<ArtifactRequest, undefined>(),
  /** The project's problems now, for the terminal panel's Problems tab (#67). */
  problems: channel<string, readonly Problem[]>(),
  /** A project file for the artifact panel, `path` relative to the root (#67). */
  projectFile: channel<{ readonly project: string; readonly path: string }, ProjectFile>(),
  /**
   * The Library's knowledge: the project's ADRs, glossary and docs and the user's global knowledge (#71).
   * For these Library reads and switches, `null` is the Welcome window's Library: global items only, their
   * inclusion for sessions without a project kept in `app.db` (#80).
   */
  knowledge: channel<string | null, KnowledgeList>(),
  /** A knowledge document with an ADR's metadata, for the Library's Preview (#71). */
  knowledgeDocument: channel<{ readonly project: string | null; readonly scope: LibraryScope; readonly path: string }, KnowledgeDocument>(),
  /** The Library's rules: what Claude Code always loads, the agent rules and the build prompts (#72). */
  rules: channel<string | null, readonly RuleItem[]>(),
  /** A listed rule's text, for the Library's Preview (#72). */
  ruleDocument: channel<
    { readonly project: string | null; readonly scope: RuleScope; readonly path: string },
    { readonly content: string; readonly hash: string }
  >(),
  /** The Library's skills and commands: the project's, the user's and the plugins' (#72). */
  skills: channel<string | null, readonly SkillItem[]>(),
  /** A listed skill's text, for the Library's Preview (#72). */
  skillDocument: channel<
    { readonly project: string | null; readonly scope: SkillScope; readonly path: string },
    { readonly content: string }
  >(),
  /** Every knowledge document's and agent rule's inclusion and each role's Always tokens (#75). */
  inclusion: channel<string | null, InclusionView>(),
  /** Sets one document's or agent rule's inclusion: the project's in `project.yaml`, a global one in `local.yaml` (#75). */
  setInclusion: channel<
    {
      readonly project: string | null
      readonly tab: InclusionTab
      readonly scope: LibraryScope
      readonly path: string
      readonly inclusion: Inclusion
    },
    undefined
  >(),
  /** Whether `.specwright/roles.md` drifted from the settings and whether `CLAUDE.md` imports it (#79). */
  rolesMap: channel<string, RolesMapStatus>(),
  /** "Regenerate" (#79): writes `.specwright/roles.md` from the project's settings. */
  regenerateRolesMap: channel<string, undefined>(),
  /** "Add to CLAUDE.md" (#79): appends `@.specwright/roles.md` to the project's `CLAUDE.md`, once. */
  addRolesImport: channel<string, undefined>(),
  /** Every skill's inclusion, the default where none is set (#78). */
  skillInclusion: channel<string | null, readonly SkillInclusionEntry[]>(),
  /** Includes a skill or not, and for which roles, in `local.yaml` (#78); the skill is never changed. */
  setSkillInclusion: channel<
    { readonly project: string | null; readonly scope: SkillScope; readonly path: string; readonly inclusion: Inclusion },
    undefined
  >(),
  /** Saves an edited doc or rule to the working tree, refused with theirs when it changed since `hash` (#73). */
  saveDocument: channel<
    {
      readonly project: string | null
      readonly tab: EditableTab
      readonly scope: RuleScope
      readonly path: string
      readonly content: string
      readonly hash: string
    },
    SaveItemResult
  >(),
  /** "New" (#73): creates a doc or an agent rule, project or global, and answers where the Library lists it. */
  createDocument: channel<
    { readonly project: string; readonly scope: LibraryScope; readonly kind: NewKind; readonly name: string },
    DocumentRef
  >(),
  /** Deletes a doc or rule, a Claude-loaded one too (#73). */
  deleteDocument: channel<
    { readonly project: string | null; readonly tab: EditableTab; readonly scope: RuleScope; readonly path: string },
    undefined
  >(),
  /** "Customize" (#74): copies the engine's default build prompt into the project; answers where the Library lists the copy. */
  customizePrompt: channel<{ readonly project: string; readonly prompt: BuildPrompt }, DocumentRef>(),
  /** "Compare with default" (#74): the current default and the project's copy. */
  compareWithDefault: channel<{ readonly project: string; readonly prompt: BuildPrompt }, PromptComparison>(),
  /** "Revert to default" (#74): deletes the project's copy of a build prompt. */
  revertPrompt: channel<{ readonly project: string; readonly prompt: BuildPrompt }, undefined>(),
  /** A spec or ticket for the artifact panel. */
  item: channel<{ readonly project: string; readonly number: number }, ItemView>(),
  /** Saves the artifact panel's edit of a spec or ticket, refused with theirs when it changed since `hash`. */
  saveItem: channel<{ readonly project: string; readonly number: number; readonly body: string; readonly hash: string }, SaveItemResult>(),
  /** "Mark ready-for-agent" (#84): adds the label to the ticket through the project's tracker; refused for a closed ticket. */
  markReady: channel<{ readonly project: string; readonly ticket: number }, undefined>(),
  /** The dry-run: the lane's next round plan, written nowhere (the engine's `plan`). */
  buildPlan: channel<LaneRequest, RoundPlan>(),
  /** The lane's runs, newest first, read from their log folders. */
  runs: channel<LaneRequest, readonly RunSummary[]>(),
  /** A run's events and output blocks so far; a screen then follows `runEvent` and `workerOutput`, skipping every `seq` it has. */
  runHistory: channel<LaneRequest & { readonly run: string }, RunHistory>(),
  /** The project's runs live now; `runEvent` tells their starts and finishes after. */
  liveRuns: channel<string, readonly LiveRun[]>(),
  /** Stops a live run at once: its workers' work is kept as WIP on their branches, and it ends as `stopped`. */
  stopRun: channel<RunRequest, undefined>(),
  /** Stops one worker of a live run, its work kept as WIP on `issue-<n>`; the run goes on. */
  stopWorker: channel<RunRequest & { readonly ticket: number }, undefined>(),
  /** Queues an instruction for a worker; the run tells `instruction.delivered` or `instruction.dropped`. */
  instruct: channel<RunRequest & { readonly ticket: number; readonly text: string }, undefined>(),
  /**
   * "Take over in chat" (#64): stops the worker, its ticket failed as "taken over", and opens
   * `issue-<n>` in the take-over worktree; the session is then started with `chatStartTakeOver`.
   */
  takeOver: channel<RunRequest & { readonly spec: number; readonly ticket: number }, TakeOver>(),
  /** Commits the take-over's changes on `issue-<n>` with `message` and removes its worktree (#64). */
  handBack: channel<{ readonly project: string; readonly ticket: number; readonly message: string }, undefined>(),
  /** Removes the take-over worktree, leaving `issue-<n>` as it was (#64). */
  discardTakeOver: channel<{ readonly project: string; readonly ticket: number }, undefined>(),
  /** Puts a failed ticket back in its live run's frontier; without one, the next start takes it anyway. */
  retry: channel<{ readonly project: string; readonly ticket: number }, undefined>(),
  /** Asks where to save a file, offering `name` in the user's downloads; `null` when the dialog is cancelled (#53). */
  chooseSavePath: channel<{ readonly name: string }, string | null>(),
  /** Writes a run's events and worker output, in `seq` order, as one text file at `path` (the engine's `exportRun`, #53). */
  exportRun: channel<LaneRequest & { readonly run: string; readonly path: string }, undefined>(),
  /** Opens a lane's pull request on GitHub in the browser; refuses any other URL. */
  openPullRequest: channel<string, undefined>(),
  /**
   * The lane whose Build tab a clicked OS notification asks the project's window to open, taken
   * once: a window the click opened reads it as it loads (#56). `null` for none.
   */
  takeBuildToOpen: channel<string, number | null>()
}

/** An event's payload type; the value carries no data at runtime. */
export interface BridgeEvent<Payload> {
  readonly payload?: Payload
}

const event = <Payload>(): BridgeEvent<Payload> => ({})

/** What main sends a window; a project window hears only its own project's. */
export const events = {
  /** The window's project engine read the overview again after its tracker changed. */
  overviewUpdated: event<OverviewUpdate>(),
  /** A file under the window's project's Library folders changed outside the app (#73). */
  libraryChanged: event<null>(),
  /** Output of the window's terminal, as the command wrote it. */
  terminalOutput: event<string>(),
  /** The terminal's command ended, with its exit code. */
  terminalExit: event<number>(),
  /** Output of a shell of the window's terminal panel, or that it exited (#65). */
  shellEvent: event<ShellEvent>(),
  /** A token was captured from `claude setup-token`'s output: what was stored, or why not. */
  claudeCaptured: event<SaveCredentialResult>(),
  /** Output of the image build the window started, as the runtime wrote it. */
  imageOutput: event<string>(),
  /** The stored credentials changed outside this window: an account was connected, or GitHub answered 401 and marked it. */
  credentialsChanged: event<null>(),
  /** A session of the window's project showed a block, changed status, or was created or renamed. */
  chatUpdated: event<ChatUpdate>(),
  /** An event of a run of the window's project, live (#52). */
  runEvent: event<RunEvent>(),
  /** A worker output block of a run of the window's project, live (#52). */
  workerOutput: event<OutputBlock>(),
  /** A run of the window's project raised a notification while the window was focused: shown as a toast (#56). */
  runNotification: event<RunNotification>(),
  /** An OS notification of the window's project was clicked: open the lane's Build tab (#56). */
  openBuild: event<number>(),
  /** Open this session of the window's project in its tab, or in the window without a project its pane (#81). */
  openSession: event<SessionToOpen>()
}

export type Events = typeof events
export type EventName = keyof Events
export type EventPayloadOf<Name extends EventName> = Events[Name] extends BridgeEvent<infer P> ? P : never

export type Channels = typeof channels
export type ChannelName = keyof Channels
export type PayloadOf<Name extends ChannelName> = Channels[Name] extends Channel<infer P, unknown> ? P : never
export type ResultOf<Name extends ChannelName> = Channels[Name] extends Channel<unknown, infer R> ? R : never

type Call<P, R> = [P] extends [undefined] ? () => Promise<R> : (payload: P) => Promise<R>

/** What the renderer sees as `window.specwright`: one method per channel, and `on` for events. */
export type Bridge = { readonly [Name in ChannelName]: Call<PayloadOf<Name>, ResultOf<Name>> } & {
  /** Listens for an event from main; returns a function that stops listening. */
  readonly on: <Name extends EventName>(name: Name, listener: (payload: EventPayloadOf<Name>) => void) => () => void
}

/** What main registers: one handler per channel, taking the payload and returning the result. */
export type BridgeHandlers = {
  readonly [Name in ChannelName]: [PayloadOf<Name>] extends [undefined]
    ? () => ResultOf<Name> | Promise<ResultOf<Name>>
    : (payload: PayloadOf<Name>) => ResultOf<Name> | Promise<ResultOf<Name>>
}

export const channelNames = Object.keys(channels) as ChannelName[]

/** The IPC channel a bridge channel travels on, shared by the preload and main. */
export const ipcChannel = (name: ChannelName): string => `specwright:${name}`

/** The IPC channel an event travels on, shared by main's send and the preload's listener. */
export const eventChannel = (name: EventName): string => `specwright:event:${name}`

/** The tag of the failure main answers with once a project's engine process has exited; its message is the exit code. */
export const ENGINE_EXITED = "engineExited"

/** A handler's answer as it crosses IPC: its result, or the message and tag it failed with. */
type Outcome = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly message: string; readonly tag?: string }

/** A main-side failure as the renderer sees it: the handler's message, and the engine's tag if it had one. */
export class BridgeError extends Error {
  override readonly name = "BridgeError"
  constructor(
    message: string,
    readonly tag: string | undefined
  ) {
    super(message)
  }
}

/** The key the preload exposes the bridge under, as `window[bridgeKey]`. */
export const bridgeKey = "specwright"

/**
 * Builds a bridge whose every method forwards its channel name and payload to `invoke`, and whose
 * `on` listens on an event's IPC channel through `listen` (`ipcRenderer.on` in the preload).
 */
export function createBridge(
  invoke: (name: ChannelName, payload: unknown) => Promise<unknown>,
  listen: (ipcName: string, listener: (payload: unknown) => void) => () => void
): Bridge {
  const call = async (name: ChannelName, payload: unknown) => {
    const outcome = (await invoke(name, payload)) as Outcome
    if (!outcome.ok) throw new BridgeError(outcome.message, outcome.tag)
    return outcome.value
  }
  const methods = Object.fromEntries(channelNames.map((name) => [name, (payload?: unknown) => call(name, payload)]))
  const on: Bridge["on"] = (name, listener) => listen(eventChannel(name), listener as (payload: unknown) => void)
  return { ...(methods as Omit<Bridge, "on">), on }
}

/** Sends an event to a window; `send` is the window's `webContents.send`. */
export function sendEvent<Name extends EventName>(
  send: (ipcName: string, payload: unknown) => void,
  name: Name,
  payload: EventPayloadOf<Name>
): void {
  send(eventChannel(name), payload)
}

/** Registers every handler under its IPC channel; `handle` is `ipcMain.handle` in the app. */
export function registerHandlers(
  handlers: BridgeHandlers,
  handle: (ipcName: string, listener: (payload: unknown) => unknown) => void
): void {
  for (const name of channelNames) {
    const handler = handlers[name] as (payload: unknown) => unknown
    handle(ipcChannel(name), async (payload): Promise<Outcome> => {
      try {
        return { ok: true, value: await handler(payload) }
      } catch (e) {
        const tag = (e as { _tag?: unknown })._tag
        const message = e instanceof Error ? e.message : String(e)
        return typeof tag === "string" ? { ok: false, message, tag } : { ok: false, message }
      }
    })
  }
}
