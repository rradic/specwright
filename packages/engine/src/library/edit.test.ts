import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readInclusionSettings, writeInclusionSetting } from "../config.js"
import { Invalid } from "../tracker.js"
import { createDocument, deleteDocument, saveDocument, watchLibrary } from "./edit.js"
import { listKnowledge, readKnowledge } from "./library.js"
import { listRules, readRule } from "./rules.js"

let root: string
let home: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "specwright-edit-"))
  home = await mkdtemp(join(tmpdir(), "specwright-home-"))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

const put = async (base: string, path: string, text: string) => {
  await mkdir(dirname(join(base, path)), { recursive: true })
  await writeFile(join(base, path), text)
}
const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false
  )
/** The hash a reader takes: SHA-256 of the text, in hex (independent of the module). */
const sha = (text: string) => createHash("sha256").update(text).digest("hex")

const paths = { adr: "docs/adr/", glossary: "GLOSSARY.md", knowledge: ["docs/", "notes/"] }
const source = () => ({ root, home, paths })
const tracker = {
  specs: async () => ({ value: [] }),
  spec: async () => {
    throw new Error("unused")
  },
  tickets: async () => ({ value: [] }),
  item: async () => {
    throw new Error("unused")
  }
} as unknown as Parameters<typeof readKnowledge>[0]["tracker"]

describe("saveDocument", () => {
  it("writes a document read at a hash to the working tree, and answers the new hash", async () => {
    await put(root, "docs/brief.md", "# Brief\n")
    const read = await readKnowledge({ ...source(), tracker }, "project", "docs/brief.md")
    expect(read.hash).toBe(sha("# Brief\n"))

    const saved = await saveDocument(source(), "knowledge", "project", "docs/brief.md", "# Brief\n\nMore.\n", read.hash)

    expect(saved).toEqual({ ok: true, hash: sha("# Brief\n\nMore.\n") })
    expect(await readFile(join(root, "docs/brief.md"), "utf8")).toBe("# Brief\n\nMore.\n")
  })

  it("refuses when the file changed since the read, with theirs and their hash; nothing is written", async () => {
    await put(home, ".specwright/agent-rules/solid.md", "# SOLID\n")
    const read = await readRule({ root, home }, "global", ".specwright/agent-rules/solid.md")
    await put(home, ".specwright/agent-rules/solid.md", "# SOLID\n\nTheirs.\n")

    const saved = await saveDocument(source(), "rules", "global", ".specwright/agent-rules/solid.md", "# SOLID\n\nMine.\n", read.hash)

    expect(saved).toEqual({ ok: false, theirs: "# SOLID\n\nTheirs.\n", hash: sha("# SOLID\n\nTheirs.\n") })
    expect(await readFile(join(home, ".specwright/agent-rules/solid.md"), "utf8")).toBe("# SOLID\n\nTheirs.\n")
    // Overwrite: saving against their hash writes ours.
    const again = await saveDocument(
      source(),
      "rules",
      "global",
      ".specwright/agent-rules/solid.md",
      "# SOLID\n\nMine.\n",
      sha("# SOLID\n\nTheirs.\n")
    )
    expect(again.ok).toBe(true)
    expect(await readFile(join(home, ".specwright/agent-rules/solid.md"), "utf8")).toBe("# SOLID\n\nMine.\n")
  })

  it("saves a Claude-loaded rule and a customized build prompt, never an engine default, a skill or an unlisted file", async () => {
    await put(root, "CLAUDE.md", "# House\n")
    await put(root, ".specwright/prompts/reviewer.md", "Review.\n")
    await put(root, ".claude/skills/grill/SKILL.md", "---\nname: grill\n---\n")
    await put(root, "src/secret.md", "no\n")

    expect((await saveDocument(source(), "rules", "project", "CLAUDE.md", "# Home\n", sha("# House\n"))).ok).toBe(true)
    expect((await saveDocument(source(), "rules", "project", ".specwright/prompts/reviewer.md", "R.\n", sha("Review.\n"))).ok).toBe(true)
    await expect(saveDocument(source(), "rules", "engine", "implementer.md", "x", "h")).rejects.toBeInstanceOf(Invalid)
    await expect(saveDocument(source(), "rules", "project", ".claude/skills/grill/SKILL.md", "x", "h")).rejects.toBeInstanceOf(Invalid)
    await expect(saveDocument(source(), "knowledge", "project", "src/secret.md", "x", sha("no\n"))).rejects.toBeInstanceOf(Invalid)
    expect(await readFile(join(root, "src/secret.md"), "utf8")).toBe("no\n")
  })
})

describe("createDocument", () => {
  it("creates a project doc under the first knowledge folder, titled by its name, listed at once", async () => {
    const created = await createDocument(source(), "project", "doc", "Billing rules")

    expect(created).toEqual({ tab: "knowledge", scope: "project", path: "docs/billing-rules.md" })
    expect(await readFile(join(root, "docs/billing-rules.md"), "utf8")).toBe("# Billing rules\n")
    expect((await listKnowledge(source())).items).toContainEqual({
      scope: "project",
      kind: "doc",
      path: "docs/billing-rules.md",
      title: "Billing rules"
    })
  })

  it("creates a global doc under ~/.specwright/knowledge/", async () => {
    const created = await createDocument(source(), "global", "doc", "Invoicing")

    expect(created).toEqual({ tab: "knowledge", scope: "global", path: "invoicing.md" })
    expect(await readFile(join(home, ".specwright/knowledge/invoicing.md"), "utf8")).toBe("# Invoicing\n")
  })

  it("creates a project rule under .specwright/agent-rules/ and a global one under ~/.specwright/agent-rules/", async () => {
    expect(await createDocument(source(), "project", "rule", "UI rules")).toEqual({
      tab: "rules",
      scope: "project",
      path: ".specwright/agent-rules/ui-rules.md"
    })
    expect(await createDocument(source(), "global", "rule", "SOLID")).toEqual({
      tab: "rules",
      scope: "global",
      path: ".specwright/agent-rules/solid.md"
    })
    expect(await readFile(join(root, ".specwright/agent-rules/ui-rules.md"), "utf8")).toBe("# UI rules\n")
    expect(await readFile(join(home, ".specwright/agent-rules/solid.md"), "utf8")).toBe("# SOLID\n")
    expect((await listRules({ root, home })).flatMap((r) => (r.group === "agent" ? [[r.scope, r.title]] : []))).toEqual([
      ["project", "UI rules"],
      ["global", "SOLID"]
    ])
  })

  it("refuses an existing file, an empty name and a name with a path in it", async () => {
    await put(root, "docs/brief.md", "# Mine\n")

    await expect(createDocument(source(), "project", "doc", "brief")).rejects.toBeInstanceOf(Invalid)
    await expect(createDocument(source(), "project", "doc", "  ")).rejects.toBeInstanceOf(Invalid)
    await expect(createDocument(source(), "project", "rule", "../escape")).rejects.toBeInstanceOf(Invalid)
    expect(await readFile(join(root, "docs/brief.md"), "utf8")).toBe("# Mine\n")
  })
})

describe("deleteDocument", () => {
  it("deletes a doc, a Claude-loaded rule and an agent rule; a global item's inclusion goes with it", async () => {
    await put(root, "docs/old.md", "# Old\n")
    await put(root, ".claude/rules/legacy.md", "# Legacy\n")
    await put(home, ".specwright/agent-rules/solid.md", "# SOLID\n")
    await writeInclusionSetting(root, "global", "agent-rules/solid.md", { include: "always", roles: ["chat"] })

    await deleteDocument(source(), "knowledge", "project", "docs/old.md")
    await deleteDocument(source(), "rules", "project", ".claude/rules/legacy.md")
    await deleteDocument(source(), "rules", "global", ".specwright/agent-rules/solid.md")

    expect(await exists(join(root, "docs/old.md"))).toBe(false)
    expect(await exists(join(root, ".claude/rules/legacy.md"))).toBe(false)
    expect(await exists(join(home, ".specwright/agent-rules/solid.md"))).toBe(false)
    expect((await readInclusionSettings(root)).global).toEqual({})
  })

  it("never deletes a skill, a build prompt or an unlisted file", async () => {
    await put(root, ".claude/skills/grill/SKILL.md", "---\nname: grill\n---\n")
    await put(root, "src/secret.md", "no\n")

    await expect(deleteDocument(source(), "rules", "project", ".claude/skills/grill/SKILL.md")).rejects.toBeInstanceOf(Invalid)
    await expect(deleteDocument(source(), "rules", "engine", "implementer.md")).rejects.toBeInstanceOf(Invalid)
    await expect(deleteDocument(source(), "knowledge", "project", "src/secret.md")).rejects.toBeInstanceOf(Invalid)
    expect(await exists(join(root, ".claude/skills/grill/SKILL.md"))).toBe(true)
    expect(await exists(join(root, "src/secret.md"))).toBe(true)
  })
})

describe("watchLibrary", () => {
  it("notifies once a file in the Library's folders changes outside the app", async () => {
    await put(root, "docs/brief.md", "# Brief\n")
    const onChange = vi.fn()
    const stop = await watchLibrary(source(), onChange)
    try {
      await writeFile(join(root, "docs/brief.md"), "# Brief\n\nEdited by hand.\n")
      await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 3000 })
    } finally {
      stop()
    }
  })

  it("notifies when a global agent rule appears in a folder that didn't exist yet", async () => {
    const onChange = vi.fn()
    const stop = await watchLibrary(source(), onChange)
    try {
      await put(home, ".specwright/agent-rules/new.md", "# New\n")
      await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 3000 })
    } finally {
      stop()
    }
  })

  it("notifies when the customized build rules or a nested CLAUDE.md change", async () => {
    await put(root, ".specwright/rules.md", "# Rules\n")
    await put(root, "packages/app/CLAUDE.md", "# App\n")
    const onChange = vi.fn()
    const stop = await watchLibrary(source(), onChange)
    try {
      await writeFile(join(root, ".specwright/rules.md"), "# Rules\n\nEdited.\n")
      await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1), { timeout: 3000 })
      await writeFile(join(root, "packages/app/CLAUDE.md"), "# App\n\nEdited.\n")
      await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(2), { timeout: 3000 })
    } finally {
      stop()
    }
  })
})

describe("saveDocument on a file deleted outside", () => {
  it("says so instead of failing on the missing file", async () => {
    await put(root, "docs/brief.md", "# Brief\n")
    await rm(join(root, "docs/brief.md"))
    await expect(saveDocument(source(), "knowledge", "project", "docs/brief.md", "x", sha("# Brief\n"))).rejects.toThrow(Invalid)
  })
})
