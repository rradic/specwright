/**
 * The `Tracker` interface both sources implement (spec #11): the local tracker reads files in the
 * repo, the GitHub tracker (spec 3) reads issues. Every method returns a `Promise` and rejects
 * with a `TrackerError`, tagged `NotFound | Conflict | Invalid | Unavailable`. A read that needs a
 * spec's lane fails with `Invalid` when two branches match its `spec-<n>-` prefix.
 */
import type { Ticket } from "@specwright/core"

/** One problem the source found in a project's specs and tickets (GLOSSARY: Diagnostic). */
export interface Diagnostic {
  /** The file (local) or issue (GitHub) the problem is in; for files, relative to the project root. */
  readonly file: string
  /** The item the problem concerns, when its number is known. */
  readonly item: number | undefined
  /** An item with an `error` diagnostic is left out of every build. */
  readonly level: "error" | "warning"
  readonly kind: DiagnosticKind
  /** Why, in one sentence a person reads. */
  readonly reason: string
}

export type DiagnosticKind =
  | "malformed"
  | "unreadable"
  | "unknown-key"
  | "id-mismatch"
  | "orphan"
  | "unknown-blocker"
  | "cycle"
  | "duplicate"
  /** GitHub: a blocker in another repo; it counts as done once closed (a warning), and until then holds the ticket out (an error). */
  | "external-blocker"

/** A read's result, together with every diagnostic found on the way. */
export interface Read<A> {
  readonly value: A
  readonly diagnostics: readonly Diagnostic[]
}

/** One spec or ticket with its body. */
export interface Item {
  readonly ticket: Ticket
  /** The body an agent is given: no `## Log` section. */
  readonly body: string
  /** The content hash taken at read; `editBody` passes it back to refuse a stale edit. */
  readonly hash: string
}

/** A spec as a project's overview lists it. */
export interface SpecSummary {
  readonly number: number
  readonly title: string
  readonly open: boolean
  /** How many tickets the spec has, open or closed. */
  readonly tickets: number
}

/** A spec or ticket to create (#62): a spec has no `parent`. */
export interface NewItem {
  readonly title: string
  readonly body: string
  readonly labels: readonly string[]
  /** The spec a ticket belongs to; absent for a spec. */
  readonly parent?: number
  readonly blockedBy?: readonly number[]
}

/** Where an engine write lands: committed in this worktree (the lane's), not in the user's tree. */
export interface WriteTarget {
  readonly worktree: string
  /** The run making the write; its commit names it in a `Specwright-Run: <run>` trailer. */
  readonly run?: string
}

/** What `subscribe` reports changed outside the IDE. */
export interface Change {
  /** A spec or ticket changed: local, something under the specs folder; GitHub, an issue. */
  readonly files: boolean
  /** A local branch or `HEAD` moved (local only). */
  readonly refs: boolean
  /** The numbers of the issues that changed, in number order (GitHub; the local source can't tell, so leaves it out). */
  readonly items?: readonly number[]
}

export interface Tracker {
  /** A spec; `NotFound` when no spec has this number. */
  spec(spec: number): Promise<Read<Item>>
  /** A spec's tickets in number order; `NotFound` when no spec has this number. */
  tickets(spec: number): Promise<Read<readonly Ticket[]>>
  /** Every spec in number order, each with its ticket count. */
  specs(): Promise<Read<readonly SpecSummary[]>>
  /** One spec or ticket; `NotFound` when nothing has this number. */
  item(number: number): Promise<Read<Item>>
  /**
   * The item numbers done as seen from this spec's lane, the frontier's `done` set (ADR 0002): the
   * spec's own items that read as closed, and any other item closed on the base branch. Another
   * spec's ticket closed only on its own lane is still in flight. `NotFound` when no spec has
   * this number.
   */
  done(spec: number): Promise<ReadonlySet<number>>

  comment(number: number, text: string, target?: WriteTarget): Promise<void>
  setLabels(number: number, labels: readonly string[]): Promise<void>
  close(number: number, target?: WriteTarget): Promise<void>
  /** `Conflict` when the item changed since the read that gave `hash`. */
  editBody(number: number, body: string, hash: string): Promise<void>
  /**
   * Creates a spec or ticket with its parent and blockers, in the user's tree (local, uncommitted)
   * or as an issue (GitHub); returns its number. One that fails part-way takes back what it made.
   * `NotFound` when `parent` is no spec.
   */
  create(item: NewItem): Promise<number>
  /**
   * Takes back an item `create` made (#62): GitHub closes the issue as not planned, the local
   * source deletes its file. `NotFound` when nothing has this number.
   */
  withdraw(number: number): Promise<void>

  /** Who `claim` assigns: the token's user on GitHub; `undefined` on the local source, where nothing is owned. */
  me(): Promise<string | undefined>
  claim(number: number): Promise<void>
  release(number: number): Promise<void>
  /** Whether the spec's lane is already in the base branch: its tip is an ancestor of it, or (GitHub) its pull request was merged; no lane is `false`. */
  landed(spec: number): Promise<boolean>
  /**
   * Gives the item the next number and rewrites every `parent` and `blocked_by` that pointed at it;
   * returns the new number. When two items share `number`, `file` (a duplicate diagnostic's) says
   * which one moves, and the other keeps it: `Invalid` without it, `NotFound` when nothing matches.
   */
  renumber(number: number, file?: string): Promise<number>
  /** Reports changes made outside the IDE; resolves to a function that stops the reports. */
  subscribe(onChange: (change: Change) => void): Promise<() => void>
  /**
   * The poll controls a host needs (brief §5). GitHub polls on an interval: `refresh` polls at once,
   * even while paused (window focus), and rejects as the poll does; `pause` stops the interval's
   * polls until `resume` (a hidden window). The local source watches its files live, so for it
   * these do nothing.
   */
  refresh(): Promise<void>
  pause(): void
  resume(): void
}

abstract class TaggedError<T extends string> extends Error {
  abstract readonly _tag: T
}

export class NotFound extends TaggedError<"NotFound"> {
  readonly _tag = "NotFound"
}

/** The item changed since it was read: `theirs` is what is there now, `ours` what was to be written. */
export class Conflict extends TaggedError<"Conflict"> {
  readonly _tag = "Conflict"
  constructor(
    message: string,
    readonly ours: string,
    readonly theirs: string
  ) {
    super(message)
  }
}

export class Invalid extends TaggedError<"Invalid"> {
  readonly _tag = "Invalid"
}

/** The source can't do this now (unreachable, or not implemented by this source yet). */
export class Unavailable extends TaggedError<"Unavailable"> {
  readonly _tag = "Unavailable"
}

/** A rate limit that holds requests past the cut-off: the engine ends its run as `rate-limited`. */
export class RateLimited extends Unavailable {
  constructor(
    message: string,
    /** The ISO instant the limit lifts. */
    readonly until: string
  ) {
    super(message)
  }
}

/** GitHub answered 401: the token was revoked or expired, and the account must be connected again. */
export class Unauthorized extends TaggedError<"Unauthorized"> {
  readonly _tag = "Unauthorized"
}

export type TrackerError = NotFound | Conflict | Invalid | Unavailable | Unauthorized
