import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { openAppState } from "../app-state/app-state.js"
import { noProjectLibrary } from "./no-project.js"

let dir: string
let home: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "specwright-no-project-"))
  home = join(dir, "home")
  await put(".specwright/knowledge/billing.md", "# Billing\n\nInvoices are monthly.\n")
  await put(".specwright/agent-rules/solid.md", "# SOLID\n\nOne reason to change.\n")
  await put(".claude/CLAUDE.md", "# Me\n")
  await put(".claude/skills/tdd/SKILL.md", "---\nname: tdd\ndescription: Test first\n---\n")
  await put(".claude/skills/deploy/SKILL.md", "---\nname: deploy\n---\n")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const put = async (path: string, text: string) => {
  await mkdir(dirname(join(home, path)), { recursive: true })
  await writeFile(join(home, path), text)
}

const ALL = ["chat", "implementer", "reviewer", "fixer"] as const
const db = () => join(dir, "app.db")

describe("the Library of sessions without a project (#80)", () => {
  it("lists only the user's global knowledge, rules and skills", async () => {
    const library = noProjectLibrary({ home, state: openAppState(db()) })

    expect((await library.knowledge()).items).toEqual([{ scope: "global", kind: "doc", path: "billing.md", title: "Billing" }])
    expect((await library.rules()).map((r) => [r.group, r.scope, r.path])).toEqual([
      ["claude", "global", ".claude/CLAUDE.md"],
      ["agent", "global", ".specwright/agent-rules/solid.md"]
    ])
    expect((await library.skills()).map((s) => [s.scope, s.name])).toEqual([
      ["global", "deploy"],
      ["global", "tdd"]
    ])
  })

  it("stores inclusion in app.db, not in any project folder, and reads it back after a restart", async () => {
    const first = noProjectLibrary({ home, state: openAppState(db()) })
    await first.setInclusion("knowledge", "global", "billing.md", { include: "always", roles: ["chat"] })
    await first.setSkillInclusion("global", ".claude/skills/deploy/SKILL.md", { include: "never", roles: ["chat"] })

    const again = noProjectLibrary({ home, state: openAppState(db()) })
    expect((await again.inclusion()).items).toEqual([
      { tab: "knowledge", scope: "global", path: "billing.md", inclusion: { include: "always", roles: ["chat"] } },
      { tab: "rules", scope: "global", path: ".specwright/agent-rules/solid.md", inclusion: { include: "mentioned", roles: ALL } }
    ])
    expect(await again.skillInclusion()).toEqual([
      { scope: "global", path: ".claude/skills/deploy/SKILL.md", inclusion: { include: "never", roles: ["chat"] } },
      { scope: "global", path: ".claude/skills/tdd/SKILL.md", inclusion: { include: "always", roles: ["chat"] } }
    ])
    expect(openAppState(db()).setting("library.noProjectInclusion")).toContain("billing.md")
  })

  it("gives a session its Always items with their content and the skills included for its roles", async () => {
    const library = noProjectLibrary({ home, state: openAppState(db()) })
    await library.setInclusion("rules", "global", ".specwright/agent-rules/solid.md", { include: "always", roles: ["chat"] })
    await library.setSkillInclusion("global", ".claude/skills/deploy/SKILL.md", { include: "never", roles: ["chat"] })

    const items = await library.includedItems()
    expect(items.find((i) => i.path === ".specwright/agent-rules/solid.md")).toMatchObject({
      inclusion: { include: "always", roles: ["chat"] },
      where: "~/.specwright/agent-rules/solid.md",
      content: "# SOLID\n\nOne reason to change.\n"
    })
    expect(await library.skillAllowlist(["chat"])).toEqual(["tdd"])
  })

  it("refuses a project item", async () => {
    const library = noProjectLibrary({ home, state: openAppState(db()) })

    await expect(library.setInclusion("knowledge", "project", "docs/a.md", { include: "always", roles: ["chat"] })).rejects.toThrow()
  })

  it("saves a global document against its hash and deletes it with its inclusion", async () => {
    const state = openAppState(db())
    const library = noProjectLibrary({ home, state })
    const { hash } = await library.knowledgeDocument("global", "billing.md")

    expect(await library.saveDocument("knowledge", "global", "billing.md", "# Billing\n\nWeekly.\n", hash)).toMatchObject({ ok: true })
    expect(await readFile(join(home, ".specwright/knowledge/billing.md"), "utf8")).toBe("# Billing\n\nWeekly.\n")
    expect(await library.saveDocument("knowledge", "global", "billing.md", "# Mine\n", hash)).toMatchObject({ ok: false })

    await library.setInclusion("knowledge", "global", "billing.md", { include: "always", roles: ["chat"] })
    await library.deleteDocument("knowledge", "global", "billing.md")
    await expect(stat(join(home, ".specwright/knowledge/billing.md"))).rejects.toThrow()
    expect(state.setting("library.noProjectInclusion")).not.toContain("billing.md")
  })

  it("tells a watcher when a global file changes", async () => {
    const library = noProjectLibrary({ home, state: openAppState(db()) })
    let changed = false
    const stop = await library.watch(() => {
      changed = true
    })
    await put(".specwright/knowledge/billing.md", "# Billing\n\nChanged by hand.\n")
    await expect.poll(() => changed, { timeout: 3000 }).toBe(true)
    stop()
  })
})
