import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { Invalid } from "../tracker.js"
import { compareWithDefault, customizePrompt, revertPrompt } from "./customize.js"
import { listRules } from "./rules.js"

const DEFAULTS = new URL("../prompts/defaults/", import.meta.url)
const defaultOf = (file: string) => readFile(new URL(file, DEFAULTS), "utf8")
/** SHA-256 of the text, in hex (independent of the module). */
const sha = (text: string) => createHash("sha256").update(text).digest("hex")

let root: string
let home: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "specwright-customize-"))
  home = await mkdtemp(join(tmpdir(), "specwright-home-"))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

const put = async (path: string, text: string) => {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), text)
}
const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false
  )
const buildRule = async (prompt: string) => (await listRules({ root, home })).find((r) => r.group === "build" && r.prompt === prompt)

describe("Customize (ADR 0004)", () => {
  it("copies a role's default into .specwright/prompts/ under a header naming the default's hash", async () => {
    const original = await defaultOf("reviewer.md")

    const ref = await customizePrompt(root, "reviewer")

    expect(ref).toEqual({ tab: "rules", scope: "project", path: ".specwright/prompts/reviewer.md" })
    expect(await readFile(join(root, ".specwright/prompts/reviewer.md"), "utf8")).toBe(
      `<!-- specwright: customized from ${sha(original)} -->\n${original}`
    )
    expect(await buildRule("reviewer")).toEqual({
      group: "build",
      prompt: "reviewer",
      state: "customized",
      scope: "project",
      path: ".specwright/prompts/reviewer.md",
      defaultChanged: false
    })
  })

  it("copies the build rules into .specwright/rules.md", async () => {
    const original = await defaultOf("rules.md")

    expect(await customizePrompt(root, "rules")).toEqual({ tab: "rules", scope: "project", path: ".specwright/rules.md" })
    expect(await readFile(join(root, ".specwright/rules.md"), "utf8")).toBe(
      `<!-- specwright: customized from ${sha(original)} -->\n${original}`
    )
  })

  it("never overwrites a copy the project already has", async () => {
    await put(".specwright/prompts/fixer.md", "Mine.\n")

    await expect(customizePrompt(root, "fixer")).rejects.toBeInstanceOf(Invalid)
    expect(await readFile(join(root, ".specwright/prompts/fixer.md"), "utf8")).toBe("Mine.\n")
  })
})

describe("the default changed since you customized", () => {
  it("is reported when the header's hash is not the current default's", async () => {
    await put(".specwright/prompts/implementer.md", `<!-- specwright: customized from ${sha("an older default\n")} -->\nMine.\n`)

    expect(await buildRule("implementer")).toMatchObject({ state: "customized", defaultChanged: true })
  })

  it("is not reported for a copy customized by hand, without a header", async () => {
    await put(".specwright/prompts/implementer.md", "Mine, copied by hand.\n")

    expect(await buildRule("implementer")).toMatchObject({ state: "customized", defaultChanged: false })
  })

  it("is never reported for a default", async () => {
    expect(await buildRule("fixer")).toMatchObject({ state: "default", defaultChanged: false })
  })
})

describe("Compare with default", () => {
  it("answers the current default and the copy without its header", async () => {
    await put(".specwright/prompts/reviewer.md", `<!-- specwright: customized from ${sha("old\n")} -->\nReview it my way.\n`)

    expect(await compareWithDefault(root, "reviewer")).toEqual({
      default: await defaultOf("reviewer.md"),
      customized: "Review it my way.\n"
    })
  })

  it("refuses a prompt the project hasn't customized", async () => {
    await expect(compareWithDefault(root, "reviewer")).rejects.toBeInstanceOf(Invalid)
  })
})

describe("Revert to default", () => {
  it("deletes the copy, so the default applies again", async () => {
    await customizePrompt(root, "fixer")

    await revertPrompt(root, "fixer")

    expect(await exists(join(root, ".specwright/prompts/fixer.md"))).toBe(false)
    expect(await buildRule("fixer")).toMatchObject({ state: "default", scope: "engine" })
  })

  it("refuses a prompt the project hasn't customized", async () => {
    await expect(revertPrompt(root, "rules")).rejects.toBeInstanceOf(Invalid)
  })
})
