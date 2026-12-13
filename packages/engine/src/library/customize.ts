/**
 * Customizing the engine's default build prompts from the Library (ADR 0004, ticket #74).
 * "Customize" copies a default into `.specwright/prompts/<role>.md` or `.specwright/rules.md`
 * under a first line naming the hash of the default it copied (`customizedHeader`), which the
 * engine strips before the prompt reaches an agent. "Compare with default" answers the current
 * default beside the copy; "Revert to default" deletes the copy. The copy goes to the working tree
 * uncommitted. A copy made by hand, without the header, is still customized.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join, sep } from "node:path"
import { customizedHeader, DEFAULT_PROMPTS, overridePath, splitCustomized } from "../prompts/render.js"
import { Invalid } from "../tracker.js"
import type { DocumentRef } from "./edit.js"
import { contentHash } from "./hash.js"
import { BUILD_PROMPTS, type BuildPrompt, defaultFile } from "./rules.js"

/** A customized prompt beside the engine's current default, both as an agent reads them (no header). */
export interface PromptComparison {
  readonly default: string
  readonly customized: string
}

const known = (prompt: BuildPrompt): BuildPrompt => {
  if (!BUILD_PROMPTS.includes(prompt)) throw new Invalid(`${String(prompt)} is not a build prompt.`)
  return prompt
}
const readDefault = (prompt: BuildPrompt) => readFile(join(DEFAULT_PROMPTS, defaultFile(known(prompt))), "utf8")
const copyPath = (prompt: BuildPrompt) => overridePath(known(prompt)).split(sep).join("/")

/** The project's copy of a build prompt; `Invalid` when it has none. */
async function readCopy(root: string, prompt: BuildPrompt): Promise<string> {
  return readFile(join(root, copyPath(prompt)), "utf8").catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") throw new Invalid(`The project has not customized the ${prompt} prompt.`)
    throw e
  })
}

/** Copies the default under its header and answers where the Library lists the copy; never over an existing copy. */
export async function customizePrompt(root: string, prompt: BuildPrompt): Promise<DocumentRef> {
  const original = await readDefault(prompt)
  const path = copyPath(prompt)
  const file = join(root, path)
  await mkdir(dirname(file), { recursive: true })
  try {
    await writeFile(file, `${customizedHeader(contentHash(original))}${original}`, { flag: "wx" })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new Invalid(`${path} already exists.`)
    throw e
  }
  return { tab: "rules", scope: "project", path }
}

/** The current default and the project's copy without its header, for the diff. */
export async function compareWithDefault(root: string, prompt: BuildPrompt): Promise<PromptComparison> {
  const customized = splitCustomized(await readCopy(root, prompt)).body
  return { default: await readDefault(prompt), customized }
}

/** Deletes the project's copy, so the engine's default applies again. */
export async function revertPrompt(root: string, prompt: BuildPrompt): Promise<void> {
  await readCopy(root, prompt)
  await rm(join(root, copyPath(prompt)))
}
