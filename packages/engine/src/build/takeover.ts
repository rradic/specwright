/**
 * Take over (spec #50, ticket #64; GLOSSARY: Take over): a human continues a stopped worker's
 * ticket in a chat session, in its own worktree `.specwright/worktrees/takeover-<n>` on `issue-<n>`
 * on the host. While that worktree exists the ticket waits in the frontier; Hand back commits it
 * and removes it, Discard removes it and leaves the branch as it was.
 */
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { blockBody, type Finding, type OutputBlock, parseReview } from "@specwright/core"
import { addWorktree, Git, removeWorktree } from "./git.js"

/** Why a taken-over worker's ticket failed. */
export const TAKEN_OVER = "taken over"

/** How many of the worker's last blocks the session's first context summarises. */
export const LAST_BLOCKS = 20
/** How long one block's text may be in that summary. */
const BLOCK_LENGTH = 500
/** How long the branch's diff may be in the first context. */
const DIFF_LENGTH = 20_000

/** A ticket taken over: its branch, its worktree, and the first context of its session. */
export interface TakeOver {
  readonly ticket: number
  readonly branch: string
  readonly worktree: string
  /** The ticket, the spec, the branch's diff against the lane tip, the worker's last blocks and any review findings, as markdown. */
  readonly context: string
}

export const takeOverTree = (root: string, ticket: number) => join(root, ".specwright", "worktrees", `takeover-${ticket}`)

/** The tickets whose take-over worktree exists. */
export async function takenOver(root: string): Promise<Set<number>> {
  const entries = await readdir(join(root, ".specwright", "worktrees")).catch(() => [] as string[])
  return new Set(entries.flatMap((e) => /^takeover-(\d+)$/.exec(e)?.slice(1).map(Number) ?? []))
}

/** Adds the take-over worktree on `issue-<n>`, cut from `lane` when the branch doesn't exist yet. */
export async function openTakeOver(root: string, ticket: number, lane: string): Promise<{ branch: string; worktree: string }> {
  const branch = `issue-${ticket}`
  const worktree = takeOverTree(root, ticket)
  if ((await takenOver(root)).has(ticket)) throw new Error(`#${ticket} is already taken over in ${worktree}.`)
  await addWorktree(root, worktree, branch, lane)
  return { branch, worktree }
}

/** Commits the take-over's changes with `message` (nothing when there are none), then removes its worktree. */
export async function handBack(root: string, ticket: number, message: string): Promise<void> {
  if (message.trim() === "") throw new Error("Handing back needs a commit message.")
  const worktree = await existing(root, ticket)
  const git = new Git(worktree)
  if ((await git.raw(["status", "--porcelain"])).trim() !== "") {
    await git.raw(["add", "-A"])
    await git.raw(["commit", "--no-verify", "-m", message.trim()])
  }
  await removeWorktree(worktree)
}

/** Removes the take-over worktree and what it held uncommitted; the branch stays as it was. */
export async function discardTakeOver(root: string, ticket: number): Promise<void> {
  const worktree = await existing(root, ticket)
  await new Git(worktree).raw(["reset", "--hard"])
  await removeWorktree(worktree)
}

async function existing(root: string, ticket: number): Promise<string> {
  if (!(await takenOver(root)).has(ticket)) throw new Error(`#${ticket} is not taken over.`)
  return takeOverTree(root, ticket)
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)

/** The take-over session's first context, from what the engine read. */
export function takeOverContext(input: {
  readonly ticket: number
  readonly branch: string
  readonly lane: string
  readonly issue: string
  readonly spec: string
  readonly diff: string
  /** The run's blocks of this ticket's worker, in `seq` order. */
  readonly blocks: readonly OutputBlock[]
}): string {
  const { ticket, branch, lane, blocks } = input
  const last = blocks.filter((b) => b.role !== "gate" || b.kind === "gate-output").slice(-LAST_BLOCKS)
  const steps = last.map((b) => `- ${b.role}${b.step ? ` (${b.step})` : ""}, ${b.kind}: ${cut(blockBody(b).trim(), BLOCK_LENGTH)}`)
  const findings = reviewFindings(blocks)
  return [
    `You are taking over ticket #${ticket} from a stopped worker, in a worktree on \`${branch}\`. Continue its work here; don't merge it into \`${lane}\`.`,
    `## Ticket #${ticket}\n\n${input.issue.trim()}`,
    `## Spec\n\n${input.spec.trim()}`,
    `## Diff of \`${branch}\` against \`${lane}\`\n\n${input.diff.trim() === "" ? "No changes yet." : `\`\`\`diff\n${cut(input.diff.trim(), DIFF_LENGTH)}\n\`\`\``}`,
    `## The worker's last steps\n\n${steps.length === 0 ? "None." : steps.join("\n")}`,
    `## Review findings\n\n${findings.length === 0 ? "None." : findings.map((f) => `- **${f.severity}** \`${f.where}\`: ${f.finding}`).join("\n")}`
  ].join("\n\n")
}

/** The findings of the worker's last readable review, if any. */
function reviewFindings(blocks: readonly OutputBlock[]): readonly Finding[] {
  const said = blocks.flatMap((b) => (b.role === "reviewer" && b.kind === "text" ? [b.text] : [])).join("\n")
  const parsed = parseReview(said)
  return "findings" in parsed ? parsed.findings : []
}
