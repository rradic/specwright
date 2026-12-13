/** The build engine and the trackers; see docs/specs-to-grill.md (specs 2 to 4). */
export const PACKAGE = "@specwright/engine"

export {
  APP_DB,
  type AppState,
  type Bounds,
  describeProject,
  openAppState,
  type ProjectSource,
  type ProjectSummary,
  type RecentProject,
  type WindowRecord
} from "./app-state/app-state.js"
export {
  type Credentials,
  createEngine,
  type Engine,
  type EngineOptions,
  type ImageBuilt,
  type Started,
  type WorkerOutput
} from "./build/engine.js"
export { containerImages, DEFAULT_DOCKERFILE, effectiveImage, type Image, type Images } from "./build/image.js"
export type { AgentRequest, AgentResult, ExecResult, OpenSandbox, Sandbox, SandboxSession } from "./build/sandbox.js"
export { type SandcastleRun, type SandcastleSandboxOptions, sandcastleSandbox } from "./build/sandcastle.js"
export {
  type AgentConfig,
  type AgentRole,
  CONFIG_FILE,
  ConfigError,
  type GateCommands,
  loadProjectConfig,
  NO_GATES,
  type ProjectConfig
} from "./config.js"
export { type GitHubTracker, type GitHubTrackerOptions, githubTracker } from "./github/tracker.js"
export {
  type Closeable,
  connectEngine,
  type Endpoint,
  EngineError,
  electronPortEndpoint,
  portEndpoint,
  serveEngine
} from "./host/ipc.js"
export { type LocalTrackerOptions, localTracker } from "./local/tracker.js"
export { type Prompt, type PromptRun, renderPrompt, type UnknownPlaceholder } from "./prompts/render.js"
export {
  type Change,
  Conflict,
  type Diagnostic,
  type DiagnosticKind,
  Invalid,
  type Item,
  NotFound,
  RateLimited,
  type Read,
  type Tracker,
  type TrackerError,
  Unavailable,
  type WriteTarget
} from "./tracker.js"
