import type { MessageKey } from "../i18n/t"
import { fuzzyScore } from "./fuzzy"

/** The palette's groups, in the order it shows them (#84). */
export const commandGroups = ["build", "specs", "tickets", "sessions", "navigate"] as const

export type CommandGroup = (typeof commandGroups)[number]

export const groupLabel: Record<CommandGroup, MessageKey> = {
  build: "palette.group.build",
  specs: "palette.group.specs",
  tickets: "palette.group.tickets",
  sessions: "palette.group.sessions",
  navigate: "palette.group.navigate"
}

/** What a command needs from the window to run: its project, the active tab's spec, a ticket. */
export type CommandContext = "project" | "spec" | "ticket"

/** Whether a command can run now, and why not: a greyed command shows the reason, never hides (#84). */
export type Availability = { readonly ok: true } | { readonly ok: false; readonly reason: string }

export const available: Availability = { ok: true }
export const unavailable = (reason: string): Availability => ({ ok: false, reason })

/** A key chord a command answers to anywhere in the window: ⌘ with `key`, and ⇧ when `shift`. */
export interface Chord {
  readonly key: string
  readonly shift?: boolean
}

/** One command of the registry. */
export interface Command {
  /** Unique in the registry. */
  readonly id: string
  readonly group: CommandGroup
  readonly label: string
  /** A second line, e.g. a skill's description. */
  readonly detail?: string
  /** The shortcut shown beside it. */
  readonly shortcut?: string
  /** The chord the palette itself binds to it; a shortcut owned elsewhere (⌘N) is only shown. */
  readonly chord?: Chord
  readonly needs: readonly CommandContext[]
  /** More text the search reads: the numbers and titles of what the command is about. */
  readonly keywords?: string
  /** The spec the command is about: the active tab's comes first. */
  readonly spec?: number
  /** Whether ⌘↵ opens what it opens in a new tab; otherwise ⌘↵ runs it as ↵ does. */
  readonly opens?: boolean
  check(): Availability
  /** Runs it; `newTab` for ⌘↵. */
  run(newTab: boolean): void
}

/**
 * The commands the palette lists for `query`, in group order: within a group, the active spec's
 * first, then the better match, then the registry's order. Every command matches an empty query.
 */
export function rankCommands(commands: readonly Command[], query: string, activeSpec: number | undefined): Command[] {
  const scored = commands.flatMap((command, index) => {
    const score = fuzzyScore(query, `${command.label} ${command.keywords ?? ""}`)
    return score === undefined ? [] : [{ command, index, score }]
  })
  const first = (c: Command) => (activeSpec !== undefined && c.spec === activeSpec ? 0 : 1)
  return scored
    .sort(
      (a, b) =>
        commandGroups.indexOf(a.command.group) - commandGroups.indexOf(b.command.group) ||
        first(a.command) - first(b.command) ||
        b.score - a.score ||
        a.index - b.index
    )
    .map((s) => s.command)
}
