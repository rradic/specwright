/** The planning rules (frontier, priority, round, ticket state, run events) land here; see spec #1. */
export const PACKAGE = "@specwright/core"

export { blockerCycles } from "./cycles.js"
export {
  type DecodedEventLine,
  decodeEventLine,
  type EventLineError,
  encodeEventLine,
  FinishReason,
  Gate,
  RUN_EVENT_KINDS,
  RunEvent,
  type RunEventKind,
  Step
} from "./events.js"
export { type Frontier, type FrontierInput, frontier, ownedByOther, READY_FOR_AGENT, type Waiting, type WaitReason } from "./frontier.js"
export { idleFinish } from "./idle-finish.js"
export {
  DEFAULT_INCLUSION,
  defaultSkillInclusion,
  estimateTokens,
  INCLUSION_MODES,
  INCLUSION_ROLES,
  type Included,
  type Inclusion,
  type InclusionItem,
  type InclusionMode,
  type InclusionRole,
  mentions,
  ROLES_MAP_HEADER,
  type RoleEstimate,
  renderRolesMap,
  resolveInclusion,
  rolesMapDrifted,
  type SkillScope,
  skillIncluded,
  TOKEN_WARNING
} from "./inclusion.js"
export { type LaneDoneInput, laneDone } from "./lane-done.js"
export { adrStatus, type Citation, type CitingItem, citedBy, glossaryTerms, termsUsed } from "./library.js"
export { type DiffLine, lineDiff } from "./line-diff.js"
export { hasLiveRun, hasLiveRunOn, type LiveRun, laneRunToShow, liveRunOf, liveRuns, nextLiveRuns, type RunsInput } from "./live-runs.js"
export {
  blockBody,
  type DecodedOutputLine,
  decodeOutputLine,
  encodeOutputLine,
  OutputBlock,
  type OutputBlockKind,
  type OutputBody,
  type OutputMeta,
  OutputRole,
  outputBlock
} from "./output.js"
export { type LaneCommit, LOOP_PART, type LoopPartInput, loopPart, type Unverified, unverifiedNotes, withLoopPart } from "./pr-body.js"
export { laneConflictCommand } from "./prepared-command.js"
export { comparePriority, type Priority, prioritize } from "./priority.js"
export { blockersFirst, type ProposedBlockers, proposalProblems } from "./proposal.js"
export {
  closeDecision,
  Decision,
  Decisions,
  decodeDecisions,
  Finding,
  isOpen,
  needsFix,
  parseReview,
  raiseDecisions,
  Severity
} from "./review.js"
export {
  type EmptySlotReason,
  emptyPlan,
  type Going,
  planRound,
  type RoundInput,
  type RoundPlan,
  type RoundWaiting,
  type RoundWaitReason,
  type TouchesClash
} from "./round.js"
export { filterRunLog, LOG_FILTERS, type LogFilter, type RunLogLine, runLog } from "./run-log.js"
export { noticeFor, noticeRoute, type RunNotice, type WindowState } from "./run-notices.js"
export {
  canStopWorker,
  failedWorkers,
  firstRunning,
  type InstructionOutcome,
  type InstructionRefusal,
  instructionRefusal,
  isPullRequestUrl,
  queuedInstructions,
  type RunFinishView,
  type RunRound,
  type RunView,
  type RunWorker,
  runIsLive,
  runView,
  type SentInstruction,
  STEPS,
  type StepState,
  type WorkerState
} from "./run-view.js"
export {
  type MarkReadyPlan,
  markReadyRefusal,
  planMarkReady,
  stateMarkedReady,
  TICKET_STATES,
  type TicketState,
  type TicketStateInput,
  ticketState
} from "./state.js"
export { parseTouches, runsAlone, SHARED, type Ticket, type Touches } from "./ticket.js"
export { checkTouches, type TouchesProject, type TouchesWarning, type TouchesWarningKind } from "./touches-check.js"
