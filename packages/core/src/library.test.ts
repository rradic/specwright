import { describe, expect, test } from "vitest"
import { adrStatus, citedBy, glossaryTerms, termsUsed } from "./index.js"

describe("adrStatus", () => {
  test("reads a Status: line", () => {
    expect(adrStatus("# Use SQLite\n\nStatus: Accepted\n\nWe use SQLite.")).toBe("Accepted")
  })

  test("reads a bold Status line as written in many ADR templates", () => {
    expect(adrStatus("# Use SQLite\n\n**Status:** Superseded by ADR 0009\n")).toBe("Superseded by ADR 0009")
  })

  test("reads a status frontmatter key", () => {
    expect(adrStatus("---\nstatus: proposed\ndate: 2026-01-02\n---\n# Use SQLite\n")).toBe("proposed")
  })

  test("is absent when the ADR states none, even when its text says 'status'", () => {
    expect(adrStatus("# One spec per lane\n\nA lane's status is shown in the IDE.\n")).toBeUndefined()
  })
})

describe("citedBy", () => {
  const adr = "docs/adr/0014-knowledge-by-injection.md"
  const items = [
    { number: 70, kind: "spec" as const, title: "Spec: Library", body: "As ADR 0014 records, delivery is by injection." },
    { number: 71, kind: "ticket" as const, title: "Library 01", body: "See ADR-0014." },
    { number: 72, kind: "ticket" as const, title: "Library 02", body: "Follows docs/adr/0014-knowledge-by-injection.md." },
    { number: 73, kind: "ticket" as const, title: "Sessions", body: "ADR 0140 and ADR 00145 are other decisions; 0014 alone is a number." },
    { number: 74, kind: "ticket" as const, title: "Palette", body: "Nothing about decisions." }
  ]

  test("finds specs and tickets citing the ADR by number, either spelling, or by file name", () => {
    expect(citedBy(adr, items)).toEqual([
      { number: 70, kind: "spec", title: "Spec: Library" },
      { number: 71, kind: "ticket", title: "Library 01" },
      { number: 72, kind: "ticket", title: "Library 02" }
    ])
  })

  test("an ADR whose file name has no number is cited by file name only", () => {
    expect(citedBy("docs/adr/use-sqlite.md", [{ number: 1, kind: "spec", title: "S", body: "per use-sqlite.md" }])).toEqual([
      { number: 1, kind: "spec", title: "S" }
    ])
  })
})

describe("glossary terms", () => {
  const glossary = [
    "# Specwright",
    "",
    "**Spec**:",
    "The problem and its decisions.",
    "_Avoid_: epic",
    "",
    "**Touches**:",
    "The keys naming the slices a ticket edits.",
    "",
    "**Build worker**:",
    "An agent building a ticket."
  ].join("\n")

  test("lists the glossary's terms", () => {
    expect(glossaryTerms(glossary)).toEqual(["Spec", "Touches", "Build worker"])
  })

  test("finds the terms an ADR's text uses, whole words in any case", () => {
    const adr = "# One spec per lane\n\nEach build worker works on one ticket; its touches decide the round. A specification is not this."
    expect(termsUsed(adr, glossaryTerms(glossary))).toEqual(["Spec", "Touches", "Build worker"])
    expect(termsUsed("A specification of nothing.", glossaryTerms(glossary))).toEqual([])
  })
})
