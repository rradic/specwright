/**
 * The tracker tools the chat agent is given in a project session (ADR 0007, ticket #62): it reads
 * specs and tickets and proposes new ones or an edit through these, over the project's Tracker,
 * whatever its source. A proposal publishes nothing: it comes back as a `Proposal` the chat shows
 * as a card, and only the human's click publishes it (`publishProposal`). A bad blocker or a cycle
 * is the tool's error result, and Touches warnings are in its text, so the agent can fix them in
 * the same turn.
 */
import { blockerCycles, checkTouches, parseTouches, type Ticket } from "@specwright/core"
import { z } from "zod"
import { NotFound, type Tracker } from "../tracker.js"
import { type SaveItemResult, saveItem } from "./items.js"

/** What the tools need of the Tracker. */
export type ToolsTracker = Pick<Tracker, "spec" | "tickets" | "specs" | "item" | "editBody" | "create" | "withdraw">

/** A ticket in a `propose_tickets` call, as its confirmation card shows it. */
export interface ProposedTicket {
  readonly title: string
  readonly body: string
  /** Items that exist already. */
  readonly blockedBy: readonly number[]
  /** Other tickets of the proposal, by their place in it, from 1. */
  readonly blockedByProposed: readonly number[]
  /** The ticket's Touches warnings, as sentences. */
  readonly warnings: readonly string[]
}

export type Proposal =
  /** A new spec. */
  | { readonly kind: "spec"; readonly title: string; readonly body: string }
  /** A new body for a spec or ticket: `before` and `hash` as read when proposed. */
  | {
      readonly kind: "edit"
      readonly number: number
      readonly title: string
      readonly before: string
      readonly body: string
      readonly hash: string
    }
  /** New tickets for `spec`, published together. */
  | { readonly kind: "tickets"; readonly spec: number; readonly specTitle: string; readonly tickets: readonly ProposedTicket[] }

/** What a tool gives back: the text the agent reads, whether it failed, and the proposal it made, if any. */
export interface ToolAnswer {
  readonly text: string
  readonly isError: boolean
  readonly proposal?: Proposal
}

/** A published proposal's item numbers; an edit refused because the item changed since it was read; or a failure, rolled back. */
export type PublishResult =
  | { readonly ok: true; readonly numbers: readonly number[] }
  | { readonly ok: false; readonly conflict: { readonly theirs: string; readonly hash: string } }
  | { readonly ok: false; readonly reason: string }

/** The labels a published spec and ticket get; `ready-for-agent` is a human's to give (brief §2). */
const SPEC_LABELS = ["spec"]
const TICKET_LABELS = ["ticket", "needs-triage"]

const number = z.number().int().positive()

/** Each tool's name, what the agent is told it does, and its input as a zod shape. */
export const TRACKER_TOOLS = {
  read_item: {
    description: "Read one spec or ticket of this project by its number: title, state, labels, parent, blockers and body.",
    input: { number: number.describe("The spec's or ticket's number.") }
  },
  list_specs: {
    description: "List this project's specs: number, title, state and how many tickets each has.",
    input: {}
  },
  list_tickets: {
    description: "List a spec's tickets: number, title, state, labels and blockers.",
    input: { spec: number.describe("The spec's number.") }
  },
  propose_spec: {
    description:
      "Propose a new spec. Nothing is saved: the human sees it as a card and accepts or discards it. The body is the spec's markdown without its title.",
    input: { title: z.string().min(1).describe("The title, starting `Spec: `."), body: z.string().describe("The spec's markdown body.") }
  },
  propose_tickets: {
    description:
      "Propose a spec's tickets, published together only when the human confirms them on a card. A blocker is an existing item (`blocked_by`) or an earlier ticket of this proposal by its place in the list, from 1 (`blocked_by_proposed`). A blocker that doesn't exist or a cycle fails the call; Touches warnings come back in the result.",
    input: {
      spec: number.describe("The spec the tickets belong to."),
      tickets: z
        .array(
          z.object({
            title: z.string().min(1),
            body: z.string().describe("The ticket's markdown body, with its `## Touches` section."),
            blocked_by: z.array(number).optional().describe("Existing items' numbers."),
            blocked_by_proposed: z.array(number).optional().describe("Places in this list, from 1.")
          })
        )
        .min(1)
    }
  },
  propose_edit: {
    description:
      "Propose a new body for an existing spec or ticket. Nothing is saved: the human sees the diff on a card and accepts or discards it.",
    input: { number: number.describe("The spec's or ticket's number."), body: z.string().describe("The whole new body.") }
  }
} as const

export type TrackerToolName = keyof typeof TRACKER_TOOLS

export const TRACKER_TOOL_NAMES = Object.keys(TRACKER_TOOLS) as TrackerToolName[]

const ok = (text: string, proposal?: Proposal): ToolAnswer => (proposal ? { text, isError: false, proposal } : { text, isError: false })
const failed = (text: string): ToolAnswer => ({ text, isError: true })
const why = (e: unknown) => (e instanceof Error ? e.message : String(e))
const refs = (numbers: readonly number[]) => numbers.map((n) => `#${n}`).join(", ")

function describeTicket(t: Ticket): string {
  const parts = [t.open ? "open" : "closed"]
  if (t.labels.length > 0) parts.push(`labels ${t.labels.join(", ")}`)
  if (t.blockedBy.length > 0) parts.push(`blocked by ${refs(t.blockedBy)}`)
  return `#${t.number} ${t.title} (${parts.join("; ")})`
}

/** Every ticket of the project, for the Touches check's known keys. */
async function projectTickets(tracker: ToolsTracker): Promise<Ticket[]> {
  const { value: specs } = await tracker.specs()
  const all = await Promise.all(specs.map(async (s) => (await tracker.tickets(s.number)).value))
  return all.flat()
}

/** Runs the tool `name` with the agent's `input`. A tracker failure is the tool's error result, never a throw. */
export async function runTrackerTool(tracker: ToolsTracker, name: string, input: unknown): Promise<ToolAnswer> {
  if (!(name in TRACKER_TOOLS)) return failed(`No tool ${name}.`)
  const tool = name as TrackerToolName
  const parsed = z.object(TRACKER_TOOLS[tool].input).safeParse(input ?? {})
  if (!parsed.success) return failed(`The input doesn't fit ${name}: ${parsed.error.message}`)
  try {
    return await run(tracker, tool, parsed.data as never)
  } catch (e) {
    return failed(e instanceof NotFound ? why(e) : `${name} failed: ${why(e)}`)
  }
}

type Inputs = { [K in TrackerToolName]: z.infer<z.ZodObject<(typeof TRACKER_TOOLS)[K]["input"]>> }

async function run<K extends TrackerToolName>(tracker: ToolsTracker, tool: K, input: Inputs[K]): Promise<ToolAnswer> {
  switch (tool) {
    case "read_item": {
      const { number } = input as Inputs["read_item"]
      const { value, diagnostics } = await tracker.item(number)
      const t = value.ticket
      const lines = [
        `#${t.number} ${t.title}`,
        `State: ${t.open ? "open" : "closed"}`,
        `Labels: ${t.labels.join(", ") || "none"}`,
        ...(t.spec === undefined ? [] : [`Spec: #${t.spec}`]),
        ...(t.blockedBy.length === 0 ? [] : [`Blocked by: ${refs(t.blockedBy)}`]),
        ...diagnostics.map((d) => `Problem: ${d.reason}`),
        "",
        value.body
      ]
      return ok(lines.join("\n"))
    }
    case "list_specs": {
      const { value } = await tracker.specs()
      if (value.length === 0) return ok("This project has no specs yet.")
      return ok(value.map((s) => `#${s.number} ${s.title} (${s.open ? "open" : "closed"}, ${s.tickets} tickets)`).join("\n"))
    }
    case "list_tickets": {
      const { spec } = input as Inputs["list_tickets"]
      const { value } = await tracker.tickets(spec)
      if (value.length === 0) return ok(`Spec #${spec} has no tickets yet.`)
      return ok(value.map(describeTicket).join("\n"))
    }
    case "propose_spec": {
      const { title, body } = input as Inputs["propose_spec"]
      return ok(`Proposed the spec "${title}" as a card. Nothing is saved until the human accepts it.`, { kind: "spec", title, body })
    }
    case "propose_edit": {
      const { number, body } = input as Inputs["propose_edit"]
      const { value } = await tracker.item(number)
      return ok(`Proposed an edit of #${number} as a card. Nothing is saved until the human accepts it.`, {
        kind: "edit",
        number,
        title: value.ticket.title,
        before: value.body,
        body,
        hash: value.hash
      })
    }
    case "propose_tickets":
      return proposeTickets(tracker, input as Inputs["propose_tickets"])
  }
  return failed(`No tool ${String(tool)}.`)
}

async function proposeTickets(tracker: ToolsTracker, input: Inputs["propose_tickets"]): Promise<ToolAnswer> {
  const { value: spec } = await tracker.spec(input.spec)
  const errors: string[] = []
  const existing = [...new Set(input.tickets.flatMap((t) => t.blocked_by ?? []))].sort((a, b) => a - b)
  const missing = new Set<number>()
  for (const n of existing) {
    try {
      await tracker.item(n)
    } catch (e) {
      if (!(e instanceof NotFound)) throw e
      missing.add(n)
    }
  }
  const count = input.tickets.length
  input.tickets.forEach((t, i) => {
    const place = i + 1
    for (const n of t.blocked_by ?? []) {
      if (missing.has(n)) errors.push(`Ticket ${place} ("${t.title}") is blocked by #${n}, which doesn't exist.`)
    }
    for (const p of t.blocked_by_proposed ?? []) {
      if (p === place) errors.push(`Ticket ${place} ("${t.title}") is blocked by itself.`)
      else if (p > count) errors.push(`Ticket ${place} ("${t.title}") is blocked by ticket ${p}, but the proposal has ${count}.`)
    }
  })
  const cycles = blockerCycles(input.tickets.map((t, i) => ({ number: i + 1, blockedBy: t.blocked_by_proposed ?? [] })))
  const seen = new Set<string>()
  for (const cycle of cycles.values()) {
    const key = [...new Set(cycle)].sort((a, b) => a - b).join(",")
    if (seen.has(key) || cycle.length <= 2) continue
    seen.add(key)
    errors.push(`Tickets ${cycle.join(" → ")} are in a blocker cycle; none of them could ever start.`)
  }
  if (errors.length > 0) return failed(`Nothing was proposed:\n${errors.map((e) => `- ${e}`).join("\n")}`)

  const known = await projectTickets(tracker)
  const tickets: ProposedTicket[] = input.tickets.map((t) => ({
    title: t.title,
    body: t.body,
    blockedBy: [...new Set(t.blocked_by ?? [])].sort((a, b) => a - b),
    blockedByProposed: [...new Set(t.blocked_by_proposed ?? [])].sort((a, b) => a - b),
    warnings: checkTouches({ number: undefined, touches: parseTouches(t.body) }, { tickets: known, ignore: [] }).map((w) => w.message)
  }))
  const warnings = tickets.flatMap((t, i) => t.warnings.map((w) => `- Ticket ${i + 1} ("${t.title}"): ${w}`))
  const text = [
    `Proposed ${count} tickets for spec #${input.spec} on a confirmation card. Nothing is published until the human clicks Publish.`,
    ...(warnings.length === 0 ? [] : ["Touches warnings:", ...warnings])
  ].join("\n")
  return ok(text, { kind: "tickets", spec: input.spec, specTitle: spec.ticket.title, tickets })
}

/**
 * Publishes a proposal through the Tracker. Tickets are created blockers first, each with its
 * parent and blockers; when one fails, every ticket created so far is withdrawn (GitHub: closed as
 * not planned) and the result says why. An edit is saved against the hash it was read with, or
 * against `hash` (Overwrite after a conflict).
 */
export async function publishProposal(tracker: ToolsTracker, proposal: Proposal, hash?: string): Promise<PublishResult> {
  switch (proposal.kind) {
    case "spec":
      return { ok: true, numbers: [await tracker.create({ title: proposal.title, body: proposal.body, labels: SPEC_LABELS })] }
    case "edit": {
      const saved: SaveItemResult = await saveItem(tracker, proposal.number, proposal.body, hash ?? proposal.hash)
      return saved.ok ? { ok: true, numbers: [proposal.number] } : { ok: false, conflict: { theirs: saved.theirs, hash: saved.hash } }
    }
    case "tickets":
      return publishTickets(tracker, proposal)
  }
}

async function publishTickets(tracker: ToolsTracker, proposal: Proposal & { kind: "tickets" }): Promise<PublishResult> {
  const order = blockersFirst(proposal.tickets)
  if (order === undefined) return { ok: false, reason: "The tickets' blockers form a cycle." }
  const numbers = new Map<number, number>()
  for (const place of order) {
    const t = proposal.tickets[place - 1] as ProposedTicket
    try {
      const created = await tracker.create({
        title: t.title,
        body: t.body,
        labels: TICKET_LABELS,
        parent: proposal.spec,
        blockedBy: [...t.blockedBy, ...t.blockedByProposed.map((p) => numbers.get(p) as number)]
      })
      numbers.set(place, created)
    } catch (e) {
      const made = [...numbers.values()]
      const kept: number[] = []
      for (const n of [...made].reverse()) await tracker.withdraw(n).catch(() => kept.push(n))
      const back = made.length === 0 ? "Nothing was created." : `Took back ${refs(made.filter((n) => !kept.includes(n)))}.`
      const left = kept.length === 0 ? "" : ` Couldn't take back ${refs(kept.reverse())}; close them by hand.`
      return { ok: false, reason: `Creating "${t.title}" failed: ${why(e)} ${back}${left}` }
    }
  }
  return { ok: true, numbers: proposal.tickets.map((_, i) => numbers.get(i + 1) as number) }
}

/** The tickets' places in an order where each comes after its blockers; `undefined` on a cycle. */
function blockersFirst(tickets: readonly ProposedTicket[]): number[] | undefined {
  const order: number[] = []
  const placed = new Set<number>()
  while (order.length < tickets.length) {
    const next = tickets.findIndex((t, i) => !placed.has(i + 1) && t.blockedByProposed.every((p) => placed.has(p)))
    if (next === -1) return undefined
    order.push(next + 1)
    placed.add(next + 1)
  }
  return order
}
