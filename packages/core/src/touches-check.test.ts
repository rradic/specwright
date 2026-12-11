import { describe, expect, test } from "vitest"
import { checkTouches, type Ticket } from "./index.js"

const keys = (...k: string[]): Ticket["touches"] => new Set(k)

// The project: three tickets already written, and one append-only list on the ignore list.
const project = {
  tickets: [
    { number: 3, touches: keys("core:ticket") },
    { number: 4, touches: keys("core:frontier", "core:priority") },
    { number: 5, touches: undefined }
  ],
  ignore: ["glossary.md"]
}

describe("checkTouches", () => {
  test("a ticket with known keys has no warnings", () => {
    expect(checkTouches({ number: 6, touches: keys("core:frontier") }, project)).toEqual([])
  })

  test("a ticket with no Touches warns that it runs alone", () => {
    expect(checkTouches({ number: 6, touches: undefined }, project)).toEqual([
      {
        kind: "runs-alone",
        key: undefined,
        suggestion: undefined,
        message: "No Touches: this ticket runs alone, with nothing beside it in its round."
      }
    ])
  })

  test("a ticket with `shared` warns that it runs alone", () => {
    expect(checkTouches({ number: 6, touches: keys("shared") }, project)).toEqual([
      {
        kind: "runs-alone",
        key: "shared",
        suggestion: undefined,
        message: "`shared`: this ticket runs alone, with nothing beside it in its round."
      }
    ])
  })

  test("a new key close to a known one names it", () => {
    expect(checkTouches({ number: 6, touches: keys("core:frontiers") }, project)).toEqual([
      {
        kind: "new-key",
        key: "core:frontiers",
        suggestion: "core:frontier",
        message: "`core:frontiers` is new in this project; did you mean `core:frontier`?"
      }
    ])
  })

  test("a new key far from every known one has no suggestion", () => {
    expect(checkTouches({ number: 6, touches: keys("renderer:graph") }, project)).toEqual([
      {
        kind: "new-key",
        key: "renderer:graph",
        suggestion: undefined,
        message: "`renderer:graph` is new in this project."
      }
    ])
  })

  test("a ticket's own keys don't count as seen when it is edited", () => {
    const edited = { number: 4, touches: keys("core:priority") }
    const others = { tickets: [{ number: 4, touches: keys("core:priority") }], ignore: [] }
    expect(checkTouches(edited, others).map((w) => w.kind)).toEqual(["new-key"])
  })

  test("a key on the ignore list warns that it should not be a key, case-insensitively", () => {
    expect(checkTouches({ number: 6, touches: keys("glossary.md") }, { ...project, ignore: ["GLOSSARY.md"] })).toEqual([
      {
        kind: "ignored-key",
        key: "glossary.md",
        suggestion: undefined,
        message: "`glossary.md` is on the project's ignore list (an append-only list): it should not be a Touches key."
      }
    ])
  })

  test("an ignored key used by another ticket is never suggested", () => {
    const used = { tickets: [{ number: 3, touches: keys("glossary.md") }], ignore: ["glossary.md"] }
    expect(checkTouches({ number: 6, touches: keys("glossary.mdx") }, used)).toEqual([
      {
        kind: "new-key",
        key: "glossary.mdx",
        suggestion: undefined,
        message: "`glossary.mdx` is new in this project."
      }
    ])
  })

  test("several warnings come together; a ticket still being written has no number", () => {
    expect(
      checkTouches({ number: undefined, touches: keys("shared", "core:tiket") }, project).map((w) => [w.kind, w.key, w.suggestion])
    ).toEqual([
      ["runs-alone", "shared", undefined],
      ["new-key", "core:tiket", "core:ticket"]
    ])
  })
})
