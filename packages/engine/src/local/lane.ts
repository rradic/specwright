/**
 * What the local tracker reads from branches other than the working tree (spec #11, ADR 0002): a
 * spec's lane, found by its `spec-<n>-` prefix, and which items are closed on a branch tip. Files
 * on a branch are read with `git ls-tree` and `git cat-file --batch`, never by checking it out, so
 * the working tree is left untouched.
 */
import { spawn } from "node:child_process"
import { posix } from "node:path"
import { simpleGit } from "simple-git"
import { Invalid, Unavailable } from "../tracker.js"
import { parseItemFile } from "./format.js"

const why = (e: unknown) => (e instanceof Error ? e.message : String(e))

async function git<A>(what: string, run: () => Promise<A>): Promise<A> {
  try {
    return await run()
  } catch (e) {
    throw new Unavailable(`Can't ${what}: ${why(e)}`)
  }
}

const lanePrefix = (spec: number) => `spec-${spec}-`
const lanePattern = (spec: number) => `refs/heads/${lanePrefix(spec)}*`
const matchingLanes = (branches: readonly string[], spec: number) => branches.filter((b) => b.startsWith(lanePrefix(spec)))

/** The local branches matching the spec's lane prefix, sorted; `merged` keeps those in that ref. */
async function laneBranches(root: string, spec: number, merged?: string): Promise<string[]> {
  const args = ["for-each-ref", "--format=%(refname:short)", ...(merged ? [`--merged=${merged}`] : []), lanePattern(spec)]
  const out = await git("list the lanes", () => simpleGit(root).raw(args))
  return matchingLanes(out.split("\n"), spec).sort()
}

/**
 * The lane each spec's run would take (ADR 0002), from one listing of the `spec-*` branches: its
 * branch when exactly one matches, `fresh(spec)` (the name a first run creates) when none does, and
 * `undefined` when two do, as `findLane` refuses them.
 */
export async function lanesOf<S extends { number: number }>(
  root: string,
  specs: readonly S[],
  fresh: (spec: S) => string
): Promise<Map<number, string | undefined>> {
  const out = await git("list the lanes", () => simpleGit(root).raw(["for-each-ref", "--format=%(refname:short)", "refs/heads/spec-*"]))
  const branches = out.split("\n")
  return new Map(
    specs.map((spec) => {
      const found = matchingLanes(branches, spec.number)
      return [spec.number, found.length === 0 ? fresh(spec) : found.length === 1 ? found[0] : undefined]
    })
  )
}

/** The spec's lane, `undefined` when there is none; `Invalid` naming both when two branches match. */
export async function findLane(root: string, spec: number): Promise<string | undefined> {
  const found = await laneBranches(root, spec)
  if (found.length > 1) {
    throw new Invalid(`Spec #${spec} has ${found.length} lanes: ${found.join(", ")}. Keep one \`spec-${spec}-\` branch.`)
  }
  return found[0]
}

/** Whether the lane's tip is an ancestor of `base`, so the lane is already in it. */
export async function isLanded(root: string, lane: string, base: string): Promise<boolean> {
  const out = await git("check the lane against the base", () =>
    simpleGit(root).raw(["for-each-ref", "--format=%(refname:short)", `--merged=${base}`, `refs/heads/${lane}`])
  )
  return out.trim() !== ""
}

/** A spec or ticket file's place under the specs folder: `<dir>/spec.md` or `<dir>/tickets/<name>.md`. */
const isItemPath = (specsDir: string, path: string): boolean => {
  const rest = posix.relative(specsDir, path).split("/")
  return (rest.length === 2 && rest[1] === "spec.md") || (rest.length === 3 && rest[1] === "tickets" && (rest[2]?.endsWith(".md") ?? false))
}

/** The contents of these blobs, in order, through one `git cat-file --batch`; a missing one is skipped. */
function catFile(root: string, shas: readonly string[]): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["cat-file", "--batch"], { cwd: root })
    const chunks: Buffer[] = []
    let stderr = ""
    child.stdout.on("data", (c: Buffer) => chunks.push(c))
    child.stderr.on("data", (c: Buffer) => {
      stderr += c.toString()
    })
    child.on("error", reject)
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(stderr.trim() || `git cat-file exited with ${code}`))
      const out = Buffer.concat(chunks)
      const contents: string[] = []
      let at = 0
      while (at < out.length) {
        const eol = out.indexOf(0x0a, at)
        if (eol < 0) break
        const [, type, size] = out.subarray(at, eol).toString().split(" ")
        if (type === "missing" || size === undefined) {
          at = eol + 1
          continue
        }
        const end = eol + 1 + Number(size)
        contents.push(out.subarray(eol + 1, end).toString("utf8"))
        at = end + 1
      }
      resolve(contents)
    })
    child.stdin.end(shas.map((s) => `${s}\n`).join(""))
  })
}

/**
 * The numbers of the items whose file on `ref` says `status: closed`, matched by `id`. A file that
 * doesn't parse on `ref` is passed over: definitions and their diagnostics come from the working tree.
 */
export async function closedOn(root: string, specsDir: string, ref: string): Promise<Set<number>> {
  const dir = posix.normalize(specsDir).replace(/\/$/, "")
  const listing = await git(`list ${dir} on ${ref}`, () => simpleGit(root).raw(["ls-tree", "-r", "-z", ref, "--", dir]))
  const shas = listing
    .split("\0")
    .map((line) => /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line))
    .filter((m): m is RegExpExecArray => m !== null && isItemPath(dir, m[2] ?? ""))
    .map((m) => m[1] ?? "")
  if (!shas.length) return new Set()
  const contents = await git(`read ${dir} on ${ref}`, () => catFile(root, shas))
  const closed = new Set<number>()
  for (const text of contents) {
    const parsed = parseItemFile(text)
    if (parsed.ok && !parsed.file.open) closed.add(parsed.file.id)
  }
  return closed
}
