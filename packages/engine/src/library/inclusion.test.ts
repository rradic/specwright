import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { includedItems, listInclusion, missingGlobals, setInclusion } from "./inclusion.js"

let root: string
let home: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "specwright-inclusion-"))
  home = await mkdtemp(join(tmpdir(), "specwright-home-"))
  await put(root, ".specwright/project.yaml", "# team config\nsource: local\nbase: main\npr: none\n")
  await put(root, "docs/adr/0014-use-sqlite.md", "# Use SQLite\n")
  await put(root, "docs/brief.md", "# The brief\n")
  await put(root, "CLAUDE.md", "# House\n")
  await put(root, ".specwright/agent-rules/ui.md", "# How we build UI\n")
  await put(home, ".specwright/knowledge/billing.md", "# Billing domain\n")
  await put(home, ".specwright/agent-rules/solid.md", "# SOLID\n")
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

const put = async (base: string, path: string, text: string) => {
  await mkdir(dirname(join(base, path)), { recursive: true })
  await writeFile(join(base, path), text)
}

const source = () => ({ root, home, paths: { adr: "docs/adr/", glossary: "GLOSSARY.md", knowledge: ["docs/"] } })
const ALL = ["chat", "implementer", "reviewer", "fixer"] as const
const DEFAULT = { include: "mentioned", roles: ALL } as const

describe("the Library's inclusion (#75)", () => {
  it("gives every document and agent rule the default when nothing is set, and no Claude-loaded rule or build prompt an inclusion", async () => {
    const view = await listInclusion(source())

    expect(view.items).toEqual([
      { tab: "knowledge", scope: "project", path: "docs/adr/0014-use-sqlite.md", inclusion: DEFAULT },
      { tab: "knowledge", scope: "project", path: "docs/brief.md", inclusion: DEFAULT },
      { tab: "knowledge", scope: "global", path: "billing.md", inclusion: DEFAULT },
      { tab: "rules", scope: "project", path: ".specwright/agent-rules/ui.md", inclusion: DEFAULT },
      { tab: "rules", scope: "global", path: ".specwright/agent-rules/solid.md", inclusion: DEFAULT }
    ])
    expect(view.estimate.chat).toEqual({ tokens: 0, over: false })
  })

  it("writes a project item to project.yaml by its path and a global one to local.yaml by its name, keeping comments", async () => {
    await setInclusion(source(), "knowledge", "project", "docs/adr/0014-use-sqlite.md", { include: "always", roles: ["reviewer"] })
    await setInclusion(source(), "rules", "project", ".specwright/agent-rules/ui.md", { include: "never", roles: ALL })
    await setInclusion(source(), "knowledge", "global", "billing.md", { include: "always", roles: ["chat"] })
    await setInclusion(source(), "rules", "global", ".specwright/agent-rules/solid.md", { include: "never", roles: ["fixer"] })

    const project = await readFile(join(root, ".specwright/project.yaml"), "utf8")
    expect(project).toContain("# team config")
    expect(project).toContain("docs/adr/0014-use-sqlite.md: { include: always, roles: [ reviewer ] }")
    expect(project).toContain(".specwright/agent-rules/ui.md: { include: never")
    expect(project).not.toContain("billing")
    const local = await readFile(join(root, ".specwright/local.yaml"), "utf8")
    expect(local).toContain("knowledge/billing.md: { include: always, roles: [ chat ] }")
    expect(local).toContain("agent-rules/solid.md: { include: never, roles: [ fixer ] }")

    const view = await listInclusion(source())
    expect(view.items.map((i) => [i.path, i.inclusion.include])).toEqual([
      ["docs/adr/0014-use-sqlite.md", "always"],
      ["docs/brief.md", "mentioned"],
      ["billing.md", "always"],
      [".specwright/agent-rules/ui.md", "never"],
      [".specwright/agent-rules/solid.md", "never"]
    ])
  })

  it("refuses an inclusion for a Claude-loaded rule or anything not listed", async () => {
    await expect(setInclusion(source(), "rules", "project", "CLAUDE.md", DEFAULT)).rejects.toMatchObject({ _tag: "Invalid" })
    await expect(setInclusion(source(), "knowledge", "project", "docs/missing.md", DEFAULT)).rejects.toMatchObject({ _tag: "Invalid" })
  })

  it("estimates each role's tokens from its Always items, four characters a token, flagging a role over 20k", async () => {
    await put(root, "docs/big.md", "x".repeat(80_004))
    await put(root, ".specwright/agent-rules/ui.md", "y".repeat(400))
    await setInclusion(source(), "knowledge", "project", "docs/big.md", { include: "always", roles: ["implementer"] })
    await setInclusion(source(), "rules", "project", ".specwright/agent-rules/ui.md", { include: "always", roles: ["implementer", "chat"] })

    const { estimate } = await listInclusion(source())

    expect(estimate).toEqual({
      chat: { tokens: 100, over: false },
      implementer: { tokens: 20_101, over: true },
      reviewer: { tokens: 0, over: false },
      fixer: { tokens: 0, over: false }
    })
  })

  it("names each global item local.yaml sets that is missing on this machine", async () => {
    await put(
      root,
      ".specwright/local.yaml",
      "knowledge:\n  knowledge/billing.md: { include: always }\n  knowledge/gone.md: { include: never }\n  agent-rules/old.md: { include: always }\n"
    )

    expect(await missingGlobals(source())).toEqual(["knowledge/gone.md", "agent-rules/old.md"])
  })

  it("reads each document and agent rule with its kind, title, setting and content, for delivery (#77)", async () => {
    await setInclusion(source(), "rules", "project", ".specwright/agent-rules/ui.md", { include: "always", roles: ["chat"] })

    const items = await includedItems(source())

    expect(items).toEqual([
      {
        scope: "project",
        kind: "adr",
        path: "docs/adr/0014-use-sqlite.md",
        title: "Use SQLite",
        inclusion: DEFAULT,
        where: "docs/adr/0014-use-sqlite.md",
        content: "# Use SQLite\n"
      },
      {
        scope: "project",
        kind: "doc",
        path: "docs/brief.md",
        title: "The brief",
        inclusion: DEFAULT,
        where: "docs/brief.md",
        content: "# The brief\n"
      },
      {
        scope: "global",
        kind: "doc",
        path: "billing.md",
        title: "Billing domain",
        inclusion: DEFAULT,
        where: "~/.specwright/knowledge/billing.md",
        content: "# Billing domain\n"
      },
      {
        scope: "project",
        kind: "rule",
        path: ".specwright/agent-rules/ui.md",
        title: "How we build UI",
        inclusion: { include: "always", roles: ["chat"] },
        where: ".specwright/agent-rules/ui.md",
        content: "# How we build UI\n"
      },
      {
        scope: "global",
        kind: "rule",
        path: ".specwright/agent-rules/solid.md",
        title: "SOLID",
        inclusion: DEFAULT,
        where: "~/.specwright/agent-rules/solid.md",
        content: "# SOLID\n"
      }
    ])
  })
})
