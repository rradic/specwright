/**
 * What a chat message can carry beside its text (spec #50, ticket #60): the "/" menu's skills and
 * commands, read from the folders the agent loads them from, and context chips, a spec, ticket,
 * ADR or the glossary whose current content goes with the message as an attachment.
 */
import { readdir, readFile } from "node:fs/promises"
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path"
import { type Ticket, type TicketState, ticketState } from "@specwright/core"
import { parse } from "yaml"
import { ADR_FOLDERS, firstExisting, GLOSSARIES } from "../setup/scan.js"
import { Invalid, type Tracker } from "../tracker.js"
import type { SettingSource } from "./agent.js"
import type { Chip, SessionBlock } from "./blocks.js"

/** A skill or command the "/" menu offers; choosing it puts `/<name>` in the composer. */
export interface SlashCommand {
  readonly name: string
  /** The frontmatter's `description`, else a command's first line; empty when it has neither. */
  readonly description: string
  readonly source: SettingSource
}

/**
 * The skills (`.claude/skills/<name>/SKILL.md`) and commands (`.claude/commands/**\/<name>.md`) of
 * the project (absent for a session without one) and of the user's `~/.claude`, the folders the
 * agent loads with setting sources `project` and `user`. By name; a project's wins over the user's.
 */
export async function slashCommands({ project, home }: { project: string | null; home: string }): Promise<SlashCommand[]> {
  const byName = new Map<string, SlashCommand>()
  const sources: [SettingSource, string][] = [["user", join(home, ".claude")]]
  if (project !== null) sources.push(["project", join(project, ".claude")])
  for (const [source, folder] of sources) {
    for (const command of [...(await skills(folder, source)), ...(await commands(join(folder, "commands"), source))]) {
      byName.set(command.name, command)
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

async function skills(folder: string, source: SettingSource): Promise<SlashCommand[]> {
  const entries = await readdir(join(folder, "skills"), { withFileTypes: true }).catch(() => [])
  const found: SlashCommand[] = []
  for (const entry of entries.filter((e) => e.isDirectory())) {
    const text = await readFile(join(folder, "skills", entry.name, "SKILL.md"), "utf8").catch(() => undefined)
    if (text === undefined) continue
    const { meta } = frontmatter(text)
    found.push({ name: entry.name, description: meta.description ?? "", source })
  }
  return found
}

async function commands(folder: string, source: SettingSource): Promise<SlashCommand[]> {
  const entries = await readdir(folder, { withFileTypes: true, recursive: true }).catch(() => [])
  const found: SlashCommand[] = []
  for (const entry of entries.filter((e) => e.isFile() && extname(e.name) === ".md")) {
    const text = await readFile(join(entry.parentPath, entry.name), "utf8").catch(() => undefined)
    if (text === undefined) continue
    const { meta, body } = frontmatter(text)
    const firstLine = body.split("\n").find((l) => l.trim() !== "") ?? ""
    found.push({ name: basename(entry.name, ".md"), description: meta.description ?? firstLine.trim(), source })
  }
  return found
}

function frontmatter(text: string): { meta: { description?: string }; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (match === null) return { meta: {}, body: text }
  let meta: { description?: string } = {}
  try {
    const parsed: unknown = parse(match[1] ?? "")
    if (parsed && typeof parsed === "object" && "description" in parsed && typeof parsed.description === "string") {
      meta = { description: parsed.description.trim() }
    }
  } catch {
    // Frontmatter that isn't YAML gives no description; the skill is still listed.
  }
  return { meta, body: text.slice(match[0].length) }
}

/** A chip's content as read when its message was sent; `label` is what the transcript's chip shows. */
export type Attachment = Omit<SessionBlock & { kind: "attachment" }, "kind">

/** The tracker reads a chip needs. */
export type ChipTracker = Pick<Tracker, "item" | "spec" | "tickets" | "specs" | "done">

export interface ChipSource {
  readonly tracker: ChipTracker
  /** The project's working tree. */
  readonly root: string
  /** The tickets a spec's live run is building and the ones its live or latest run failed; none without a run. */
  readonly runState?: (spec: number) => Promise<RunTickets>
}

/** What a run knows of a lane's tickets. */
export interface RunTickets {
  readonly inProgress: ReadonlySet<number>
  readonly failed: ReadonlySet<number>
}

/** Reads every chip's current content, in order. */
export function readAttachments(chips: readonly Chip[], source: ChipSource): Promise<Attachment[]> {
  return Promise.all(chips.map((chip) => readAttachment(chip, source)))
}

async function readAttachment(chip: Chip, { tracker, root }: ChipSource): Promise<Attachment> {
  switch (chip.kind) {
    case "ticket": {
      const { ticket, body } = (await tracker.item(chip.number)).value
      const done = ticket.spec === undefined ? new Set<number>() : await tracker.done(ticket.spec)
      const blockers = await Promise.all(ticket.blockedBy.map(async (b) => (await tracker.item(b)).value.ticket))
      const lines = [
        `Ticket #${ticket.number}: ${ticket.title}`,
        `State: ${stateOf(ticket, done)}`,
        `Blocked by: ${blockers.length === 0 ? "nothing" : blockers.map((b) => `#${b.number} ${b.title} (${stateOf(b, done)})`).join(", ")}`,
        `Touches: ${ticket.touches === undefined ? "none (runs alone)" : [...ticket.touches].sort().join(", ")}`,
        "",
        body
      ]
      const label = `#${ticket.number} ${ticket.title}`
      return ticket.spec === undefined
        ? { chip, label, content: lines.join("\n") }
        : { chip, spec: ticket.spec, label, content: lines.join("\n") }
    }
    case "spec": {
      const [{ ticket, body }, tickets, done] = await Promise.all([
        tracker.spec(chip.number).then((r) => r.value),
        tracker.tickets(chip.number).then((r) => r.value),
        tracker.done(chip.number)
      ])
      const lines = [
        `Spec #${ticket.number}: ${ticket.title}`,
        "",
        body,
        "Tickets:",
        ...(tickets.length === 0 ? ["- none yet"] : tickets.map((t) => `- #${t.number} ${t.title} (${stateOf(t, done)})`))
      ]
      return { chip, label: `#${ticket.number} ${ticket.title}`, content: lines.join("\n") }
    }
    case "adr": {
      const folder = await firstExisting(root, ADR_FOLDERS)
      const inside = relative(resolve(root), resolve(root, chip.path))
      if (folder === undefined || !inside.startsWith(folder) || extname(inside) !== ".md")
        throw new Invalid(`${chip.path} is not in the project's ADR folder.`)
      return fileAttachment(chip, root, chip.path)
    }
    case "glossary": {
      const path = await firstExisting(root, GLOSSARIES)
      if (path === undefined) throw new Invalid("The project has no glossary.")
      return fileAttachment(chip, root, path)
    }
    case "knowledge":
      // Inclusion attaches a Library item itself (#77); the composer offers no such chip.
      throw new Invalid("A Library document is attached by its inclusion, not as a chip.")
    case "terminal": {
      const status = chip.exitCode === undefined ? "" : ` (exit status ${chip.exitCode})`
      const heading = chip.command === undefined ? "Terminal output:" : `Terminal output of \`${chip.command}\`${status}:`
      return { chip, label: chip.label, content: `${heading}\n\n${chip.text}` }
    }
  }
}

/** A ticket's state as the lane sees it; a chip knows of no run, so never in progress or failed. */
const stateOf = (ticket: Ticket, done: ReadonlySet<number>, run?: RunTickets) =>
  ticketState(ticket, { done, inProgress: run?.inProgress ?? new Set(), failed: run?.failed ?? new Set() })

async function fileAttachment(chip: Chip, root: string, path: string): Promise<Attachment> {
  const inside = relative(resolve(root), resolve(root, path))
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) throw new Invalid(`${path} is outside the project.`)
  const content = await readFile(join(root, inside), "utf8")
  return { chip, label: inside, content: `${inside}\n\n${content}` }
}

/**
 * What the composer offers to attach; the chat sidebar draws its spec tree from the same read (#59).
 * A ticket's state is the lane's, with the live or latest run's in progress and failed when the source knows them.
 */
export interface ChipChoices {
  readonly specs: readonly {
    readonly number: number
    readonly title: string
    readonly tickets: readonly { readonly number: number; readonly title: string; readonly state: TicketState }[]
  }[]
  /** The ADRs' paths in the project, in name order. */
  readonly adrs: readonly string[]
  /** The glossary's path, when the project has one. */
  readonly glossary?: string
}

export async function chipChoices({ tracker, root, runState }: ChipSource): Promise<ChipChoices> {
  const [specs, adrFolder, glossary] = await Promise.all([
    tracker.specs().then((r) => r.value),
    firstExisting(root, ADR_FOLDERS),
    firstExisting(root, GLOSSARIES)
  ])
  const withTickets = await Promise.all(
    specs.map(async (s) => {
      const [tickets, done, run] = await Promise.all([
        tracker.tickets(s.number),
        tracker.done(s.number),
        runState?.(s.number).catch(() => undefined)
      ])
      return {
        number: s.number,
        title: s.title,
        tickets: tickets.value.map((t) => ({ number: t.number, title: t.title, state: stateOf(t, done, run) }))
      }
    })
  )
  const adrs =
    adrFolder === undefined
      ? []
      : (await readdir(join(root, adrFolder)))
          .filter((f) => extname(f) === ".md")
          .sort()
          .map((f) => `${adrFolder}${f}`)
  return { specs: withTickets, adrs, ...(glossary === undefined ? {} : { glossary }) }
}
