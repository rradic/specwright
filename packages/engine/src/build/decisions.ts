/**
 * The lane's decisions on disk (spec #19): `.specwright/logs/spec-<n>/decisions.json`, beside the
 * runs' folders so every run on the lane reads and adds to the same list. The rules (what a review
 * raises, what closing means) are core's; this module only reads and writes the file, one change
 * at a time per file, through a temporary file so a crash never leaves half a list.
 */
import { readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { type Decision, decodeDecisions } from "@specwright/core"
import { Result } from "effect"
import { Invalid } from "../tracker.js"
import { specLogDir } from "./run-log.js"

export const decisionsFile = (root: string, spec: number) => join(specLogDir(root, spec), "decisions.json")

/** The lane's decisions, open and closed; none when the file doesn't exist. `Invalid` when it can't be read as decisions. */
export async function readDecisions(root: string, spec: number): Promise<readonly Decision[]> {
  const file = decisionsFile(root, spec)
  let text: string
  try {
    text = await readFile(file, "utf8")
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return []
    throw e
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (e) {
    throw new Invalid(`${file} is not JSON: ${(e as Error).message}`)
  }
  const decoded = decodeDecisions(json)
  if (Result.isFailure(decoded)) throw new Invalid(`${file} does not hold decisions: ${String(decoded.failure)}`)
  return decoded.success
}

const queues = new Map<string, Promise<unknown>>()

/**
 * Reads the lane's decisions, hands them to `change` and writes back what it returns (nothing
 * written when it returns `undefined`). Changes to one file run one after another.
 */
export function updateDecisions<A>(
  root: string,
  spec: number,
  change: (decisions: readonly Decision[]) => { readonly decisions: readonly Decision[] | undefined; readonly result: A }
): Promise<A> {
  const file = decisionsFile(root, spec)
  const next = (queues.get(file) ?? Promise.resolve()).then(
    () => apply(root, spec, file, change),
    () => apply(root, spec, file, change)
  )
  queues.set(file, next)
  return next
}

async function apply<A>(
  root: string,
  spec: number,
  file: string,
  change: (decisions: readonly Decision[]) => { readonly decisions: readonly Decision[] | undefined; readonly result: A }
): Promise<A> {
  const { decisions, result } = change(await readDecisions(root, spec))
  if (decisions) {
    const temporary = `${file}.${process.pid}.tmp`
    await writeFile(temporary, `${JSON.stringify(decisions, null, 2)}\n`)
    await rename(temporary, file)
  }
  return result
}
