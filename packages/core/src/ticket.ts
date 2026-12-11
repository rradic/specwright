/**
 * The ticket model and Touches parsing (spec #1, ticket #3), ported from SchInternal's
 * `.sandcastle/main.ts`. Pure: plain data in, plain data out.
 */

/** The Touches key that makes a ticket run alone. */
export const SHARED = "shared"

/**
 * A ticket's Touches keys, lowercased; `undefined` means "no Touches" (no section, or a section
 * with no keys), and such a ticket runs alone.
 */
export type Touches = ReadonlySet<string> | undefined

/** A ticket from either source (GitHub or local), as plain data. */
export interface Ticket {
  /** The issue number; specs and tickets share one number space. */
  readonly number: number
  readonly title: string
  /** The parent spec's number, if the ticket has one. */
  readonly spec: number | undefined
  readonly open: boolean
  readonly labels: readonly string[]
  /** The numbers of the tickets this one is blocked by. */
  readonly blockedBy: readonly number[]
  /** The owner's login (the assignee), or `undefined` when nobody owns it. */
  readonly owner: string | undefined
  readonly touches: Touches
}

const HEADING = /^#{1,6}\s/
const TOUCHES_HEADING = /^#{2,3}\s+touches\s*$/i
const BACKTICKED = /`([^`]+)`/g
const BULLET_FIRST_WORD = /^\s*[-*+]\s+(\S+)/
const KEY = /^[a-z0-9][a-z0-9_:./-]*$/

/**
 * The Touches keys in a ticket body: under a `## Touches` or `### Touches` heading up to the next
 * heading, every backticked key on a line, or a bullet's first word when the line has no
 * backticks. Prose lines are ignored; keys are lowercased and a trailing `,`, `.` or `;` dropped.
 */
export function parseTouches(body: string | null | undefined): Touches {
  const lines = (body ?? "").split(/\r?\n/)
  const start = lines.findIndex((l) => TOUCHES_HEADING.test(l.trim()))
  if (start < 0) return undefined
  const keys = new Set<string>()
  for (const line of lines.slice(start + 1)) {
    if (HEADING.test(line.trim())) break
    const quoted = [...line.matchAll(BACKTICKED)].map((m) => m[1] ?? "")
    const bullet = BULLET_FIRST_WORD.exec(line)?.[1]
    for (const raw of quoted.length ? quoted : bullet ? [bullet] : []) {
      const key = raw
        .trim()
        .toLowerCase()
        .replace(/[,.;]$/, "")
      if (KEY.test(key)) keys.add(key)
    }
  }
  return keys.size ? keys : undefined
}

/** A ticket with no Touches, or with `shared`, runs alone: nothing joins it in a round. */
export const runsAlone = (ticket: Pick<Ticket, "touches">): boolean => ticket.touches === undefined || ticket.touches.has(SHARED)
