/** The build engine and the trackers; see docs/specs-to-grill.md (specs 2 to 4). */
export const PACKAGE = "@specwright/engine"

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
export { type GitHubTrackerOptions, githubTracker } from "./github/tracker.js"
export { type LocalTrackerOptions, localTracker } from "./local/tracker.js"
export {
  type Change,
  Conflict,
  type Diagnostic,
  type DiagnosticKind,
  Invalid,
  type Item,
  NotFound,
  type Read,
  type Tracker,
  type TrackerError,
  Unavailable,
  type WriteTarget
} from "./tracker.js"
