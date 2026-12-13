import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { Ticket } from "@specwright/core"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type LibraryTracker, listKnowledge, readKnowledge } from "./library.js"

let root: string
let home: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "specwright-library-"))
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

const DEFAULT_PATHS = { adr: "docs/adr/", glossary: "GLOSSARY.md", knowledge: ["docs/"] }

const ticket = (number: number, spec: number, title: string): Ticket => ({
  number,
  title,
  spec,
  open: true,
  labels: ["ticket"],
  blockedBy: [],
  owner: undefined,
  touches: undefined
})

/** Spec #70 citing ADR 0008 by number; its ticket #71 by file name; ticket #72 citing nothing. */
function fakeTracker(): LibraryTracker {
  const bodies = new Map([
    [70, "Delivery is by injection (ADR-0008)."],
    [71, "As 0008-knowledge-by-injection.md says."],
    [72, "Nothing to cite."]
  ])
  const item = (number: number, title: string) => ({
    value: { ticket: ticket(number, 70, title), body: bodies.get(number) ?? "", hash: "h" },
    diagnostics: []
  })
  return {
    specs: async () => ({ value: [{ number: 70, title: "Spec: Library", open: true, tickets: 2 }], diagnostics: [] }),
    spec: async () => item(70, "Spec: Library"),
    tickets: async () => ({ value: [ticket(71, 70, "Library 01"), ticket(72, 70, "Library 02")], diagnostics: [] }),
    item: async (n) => item(n, n === 71 ? "Library 01" : "Library 02")
  }
}

describe("listKnowledge", () => {
  it("lists the ADRs, the glossary, every doc under the knowledge folders and the global knowledge, each with its scope and kind", async () => {
    await put(root, "docs/adr/0008-knowledge-by-injection.md", "# Knowledge by injection\n")
    await put(root, "docs/adr/0002-one-spec-per-lane.md", "# One spec per lane\n")
    await put(root, "GLOSSARY.md", "# Specwright\n")
    await put(root, "docs/brief.md", "# The brief\n")
    await put(root, "docs/agents/sandcastle.md", "Untitled notes\n")
    await put(root, "docs/diagram.png", "not markdown")
    await put(home, ".specwright/knowledge/billing.md", "# Billing domain\n")

    const knowledge = await listKnowledge({ root, home, paths: DEFAULT_PATHS })

    expect(knowledge.items).toEqual([
      { scope: "project", kind: "adr", path: "docs/adr/0002-one-spec-per-lane.md", title: "One spec per lane" },
      { scope: "project", kind: "adr", path: "docs/adr/0008-knowledge-by-injection.md", title: "Knowledge by injection" },
      { scope: "project", kind: "glossary", path: "GLOSSARY.md", title: "Specwright" },
      { scope: "project", kind: "doc", path: "docs/agents/sandcastle.md", title: "sandcastle" },
      { scope: "project", kind: "doc", path: "docs/brief.md", title: "The brief" },
      { scope: "global", kind: "doc", path: "billing.md", title: "Billing domain" }
    ])
    expect(knowledge.looked).toEqual({
      adr: { path: "docs/adr/", found: true },
      glossary: { path: "GLOSSARY.md", found: true },
      knowledge: { paths: ["docs/"], found: true },
      global: join(home, ".specwright", "knowledge")
    })
  })

  it("lists a file once however the paths spell it", async () => {
    await put(root, "docs/adr/0001-a.md", "# A")
    await put(root, "docs/GLOSSARY.md", "# G")
    const { items } = await listKnowledge({
      root,
      home,
      paths: { adr: "./docs/adr", glossary: "./docs/GLOSSARY.md", knowledge: ["docs/"] }
    })
    expect(items.map((i) => [i.kind, i.path])).toEqual([
      ["adr", "docs/adr/0001-a.md"],
      ["glossary", "docs/GLOSSARY.md"]
    ])
  })

  it("reads the folders paths names, and says what it found nowhere", async () => {
    await put(root, "decisions/0001-use-git.md", "# Use git\n")
    await put(root, "notes/domain.md", "# Domain\n")
    await put(root, "docs/brief.md", "# Not knowledge here\n")

    const knowledge = await listKnowledge({
      root,
      home,
      paths: { adr: "decisions/", glossary: "TERMS.md", knowledge: ["notes/", "wiki/"] }
    })

    expect(knowledge.items.map((i) => [i.kind, i.path])).toEqual([
      ["adr", "decisions/0001-use-git.md"],
      ["doc", "notes/domain.md"]
    ])
    expect(knowledge.looked).toMatchObject({
      glossary: { path: "TERMS.md", found: false },
      knowledge: { paths: ["notes/", "wiki/"], found: true }
    })
  })

  it("finds nothing in a project with no ADR folder, no glossary and no docs", async () => {
    const knowledge = await listKnowledge({ root, home, paths: DEFAULT_PATHS })
    expect(knowledge.items).toEqual([])
    expect(knowledge.looked).toMatchObject({
      adr: { path: "docs/adr/", found: false },
      glossary: { path: "GLOSSARY.md", found: false },
      knowledge: { paths: ["docs/"], found: false }
    })
  })
})

describe("readKnowledge", () => {
  it("reads an ADR with its status, the specs and tickets citing it and the glossary terms it uses", async () => {
    await put(
      root,
      "docs/adr/0008-knowledge-by-injection.md",
      "# Knowledge by injection\n\nStatus: Accepted\n\nEach ticket gets its knowledge.\n"
    )
    await put(root, "GLOSSARY.md", "**Ticket**:\nA slice.\n\n**Lane**:\nA branch.\n")

    const doc = await readKnowledge(
      { root, home, paths: DEFAULT_PATHS, tracker: fakeTracker() },
      "project",
      "docs/adr/0008-knowledge-by-injection.md"
    )

    expect(doc.content).toBe("# Knowledge by injection\n\nStatus: Accepted\n\nEach ticket gets its knowledge.\n")
    expect(doc.adr).toEqual({
      status: "Accepted",
      citedBy: {
        ok: true,
        items: [
          { number: 70, kind: "spec", title: "Spec: Library" },
          { number: 71, kind: "ticket", title: "Library 01" }
        ]
      },
      terms: ["Ticket"]
    })
  })

  it("gives an ADR stating no status none, and a doc no ADR metadata", async () => {
    await put(root, "docs/adr/0002-lane.md", "# One spec per lane\n")
    await put(home, ".specwright/knowledge/billing.md", "# Billing\n")
    const source = { root, home, paths: DEFAULT_PATHS, tracker: fakeTracker() }

    expect((await readKnowledge(source, "project", "docs/adr/0002-lane.md")).adr).toEqual({
      citedBy: { ok: true, items: [] },
      terms: []
    })
    const global = await readKnowledge(source, "global", "billing.md")
    expect(global).toMatchObject({ content: "# Billing\n" })
  })

  it("says why Cited by is unknown when the tracker can't be read", async () => {
    await put(root, "docs/adr/0002-lane.md", "# One spec per lane\n")
    const tracker = { ...fakeTracker(), specs: () => Promise.reject(new Error("GitHub is down")) }
    const doc = await readKnowledge({ root, home, paths: DEFAULT_PATHS, tracker }, "project", "docs/adr/0002-lane.md")
    expect(doc.adr?.citedBy).toEqual({ ok: false, reason: "GitHub is down" })
  })

  it("refuses a path that is not a listed knowledge document", async () => {
    await put(root, "secret.md", "nope")
    const source = { root, home, paths: DEFAULT_PATHS, tracker: fakeTracker() }
    await expect(readKnowledge(source, "project", "secret.md")).rejects.toThrow(/not knowledge/)
    await expect(readKnowledge(source, "global", "../../secret.md")).rejects.toThrow(/not knowledge/)
  })
})
