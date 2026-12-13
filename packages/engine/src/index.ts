/** The build engine and the trackers; see docs/specs-to-grill.md (specs 2 to 4). */
export const PACKAGE = "@specwright/engine"

export {
  APP_DB,
  type AppState,
  type Bounds,
  CLAUDE_CODE,
  type CredentialKind,
  type CredentialSummary,
  describeProject,
  type NewSession,
  openAppState,
  type ProjectSource,
  type ProjectSummary,
  type ProjectTabs,
  type RecentProject,
  type SearchHit,
  type SessionChange,
  type SessionFacetChoice,
  type SessionFacets,
  type SessionHistory,
  type SessionHistoryQuery,
  type SessionRecord,
  type SessionScope,
  type SessionSummary,
  type SnippetPart,
  type StoredCredential,
  type StoredSessionRef,
  type Tab,
  type WindowRecord
} from "./app-state/app-state.js"
export {
  type Cipher,
  type ClaudeCredentialLabel,
  type CredentialRefusal,
  claudeCredentialLabel,
  KeychainUnavailableError,
  machineAccounts,
  readCredential,
  readCredentials,
  type StoreResult,
  storeClaudeCredential
} from "./app-state/credentials.js"
export {
  type Credentials,
  createEngine,
  type Engine,
  type EngineOptions,
  type ImageBuilt,
  type Overview,
  type OverviewSpec,
  type OverviewUpdate,
  type RunHistory,
  type RunSummary,
  type Started,
  type StartOptions,
  type TakeOver,
  type WorkerOutput
} from "./build/engine.js"
export { containerImages, DEFAULT_DOCKERFILE, effectiveImage, type Image, type Images } from "./build/image.js"
export type { AgentOutput, AgentRequest, AgentResult, ExecResult, OpenSandbox, Sandbox, SandboxSession } from "./build/sandbox.js"
export { type ProviderOptions, type SandcastleRun, type SandcastleSandboxOptions, sandcastleSandbox } from "./build/sandcastle.js"
export type { AgentConnection, AgentEvent, AgentOptions, AgentTool, ChatAgent, SettingSource } from "./chat/agent.js"
export type {
  ArtifactDecision,
  Chip,
  PermissionMode,
  SessionBlock,
  SessionEvent,
  SessionRef,
  TurnEnd
} from "./chat/blocks.js"
export {
  type ArtifactView,
  type Chat,
  type ChatOptions,
  type ChatTracker,
  type ChatUpdate,
  COMMIT_REQUEST,
  createChat,
  FILE_TOOLS,
  type NewSessionRequest,
  SCRATCH,
  type SessionStatus,
  type TakeOverRequest,
  TITLE_LENGTH,
  titleFrom
} from "./chat/chat.js"
export {
  type Attachment,
  type ChipChoices,
  type ChipTracker,
  chipChoices,
  readAttachments,
  type SlashCommand,
  slashCommands
} from "./chat/context.js"
export { type ItemTracker, type ItemView, readItem, type SaveItemResult, saveItem } from "./chat/items.js"
export { agentEvents, type QueryFn, sdkChatAgent } from "./chat/sdk-agent.js"
export {
  type Proposal,
  type ProposedTicket,
  type PublishResult,
  publishProposal,
  runTrackerTool,
  type ToolAnswer,
  type ToolsTracker,
  TRACKER_TOOL_NAMES,
  TRACKER_TOOLS,
  type TrackerToolName
} from "./chat/tracker-tools.js"
export { captureSetupToken, maskSetupToken, maskSetupTokenOutput, watchSetupToken } from "./claude-auth/setup-token.js"
export {
  type AgentConfig,
  type AgentRole,
  CONFIG_FILE,
  ConfigError,
  type GateCommands,
  type InclusionSettings,
  invalidSettingsFiles,
  LOCAL_FILE,
  loadProjectConfig,
  NO_GATES,
  type ProjectConfig,
  readInclusionSettings,
  writeInclusionSetting
} from "./config.js"
export { type GitHubTracker, type GitHubTrackerOptions, githubTracker } from "./github/tracker.js"
export {
  CLIENT_ID_SETTING,
  type CommandRunner,
  type ConnectResult,
  createGitHubAuth,
  DEFAULT_GITHUB_CLIENT_ID,
  type DeviceCode,
  type DeviceCodeResult,
  GITHUB_SCOPES,
  type GitHubAuth,
  type GitHubAuthOptions,
  type GitHubRefusal
} from "./github-auth/github-auth.js"
export {
  type Closeable,
  connectEngine,
  type Endpoint,
  EngineError,
  electronPortEndpoint,
  portEndpoint,
  serveEngine
} from "./host/ipc.js"
export { openProjectEngine, type ProjectHostOptions, serveProject } from "./host/project.js"
export { loginShellPath } from "./host/shell-path.js"
export { compareWithDefault, customizePrompt, type PromptComparison, revertPrompt } from "./library/customize.js"
export {
  createDocument,
  type DocumentRef,
  deleteDocument,
  type EditableTab,
  type NewKind,
  type SaveDocumentResult,
  saveDocument,
  watchLibrary
} from "./library/edit.js"
export {
  type IncludedItem,
  type InclusionEntry,
  type InclusionTab,
  type InclusionView,
  includedItems,
  listInclusion,
  missingGlobals,
  setInclusion
} from "./library/inclusion.js"
export { type AgentLayout, CLAUDE_CODE_LAYOUT } from "./library/layout.js"
export {
  GLOBAL_KNOWLEDGE,
  type KnowledgeDocument,
  type KnowledgeItem,
  type KnowledgeKind,
  type KnowledgeList,
  type LibraryScope,
  listKnowledge,
  readKnowledge
} from "./library/library.js"
export { NO_PROJECT_INCLUSION, type NoProjectLibrary, type NoProjectSource, noProjectLibrary } from "./library/no-project.js"
export { addRolesImport, ROLES_IMPORT, ROLES_MAP_FILE, type RolesMapStatus, regenerateRolesMap, rolesMap } from "./library/roles-map.js"
export {
  AGENT_RULES,
  type BuildPrompt,
  listRules,
  listSkills,
  type RuleItem,
  type RuleScope,
  readRule,
  readSkill,
  type SkillItem,
  type SkillScope
} from "./library/rules.js"
export {
  listSkillInclusion,
  type SkillInclusionEntry,
  type SkillMount,
  setSkillInclusion,
  skillAllowlist,
  skillsForRole
} from "./library/skill-inclusion.js"
export { type LocalTrackerOptions, localTracker } from "./local/tracker.js"
export {
  collectProblems,
  type Problem,
  type ProblemSource,
  type ProblemTarget,
  type ProblemTracker,
  type ProjectFile,
  readProjectFile
} from "./problems/problems.js"
export { type Prompt, type PromptRun, renderPrompt, type UnknownPlaceholder } from "./prompts/render.js"
export {
  applyOnboarding,
  LOCAL_IGNORE,
  LOGS_IGNORE,
  type OnboardingView,
  onboardingView,
  onboardingYaml,
  type ProjectSettingsView,
  projectSandbox,
  projectSettingsView,
  type SettingsRefusal,
  type SettingsResult,
  type Settled,
  saveProjectSettings,
  type YamlLine
} from "./setup/apply.js"
export { createInitialCommit, initializeGit, setGitIdentity } from "./setup/git.js"
export {
  type GitQuestionId,
  type MachineAccounts,
  type OnboardingAnswers,
  onboardingPlan,
  type Question,
  type QuestionAnswers,
  type QuestionId,
  type QuestionOption,
  type ReadyBy,
  type Reason,
  type SettledAnswers
} from "./setup/plan.js"
export {
  buildProjectImage,
  type ImageState,
  projectSandboxStatus,
  SANDBOX_DOWNLOAD,
  type SandboxConfig,
  type SandboxRuntime,
  type SandboxStatus,
  sandboxStatus,
  startSandbox
} from "./setup/sandbox.js"
export {
  gitPrerequisites,
  missingPrerequisites,
  onPath,
  type Prerequisite,
  type Remote,
  type RepoScan,
  type ScanOptions,
  scanRepo
} from "./setup/scan.js"
export { type CommandBlock, createShellCommands, type LastCommand, plainText, type ShellCommands } from "./terminal/commands.js"
export { SHELL_INTEGRATION, type ShellLaunch, shellLaunch, writeShellIntegration } from "./terminal/integration.js"
export type { Pty, PtyOptions, PtySize, SpawnPty } from "./terminal/pty.js"
export {
  createSetupTokenTerminals,
  type SetupTokenEvent,
  type SetupTokenTerminals
} from "./terminal/setup-token-terminal.js"
export {
  createTerminals,
  FALLBACK_LINES,
  type ShellOutput,
  type ShellView,
  type TerminalEvent,
  type Terminals,
  type TerminalsOptions
} from "./terminal/terminals.js"
export {
  type Change,
  Conflict,
  type Diagnostic,
  type DiagnosticKind,
  Invalid,
  type Item,
  type NewItem,
  NotFound,
  RateLimited,
  type Read,
  type SpecSummary,
  type Tracker,
  type TrackerError,
  Unauthorized,
  Unavailable,
  type WriteTarget
} from "./tracker.js"
