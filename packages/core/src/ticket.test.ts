import { describe, expect, test } from "vitest"
import { parseTouches, runsAlone, type Ticket } from "./index.js"

const ticket = (touches: Ticket["touches"]): Ticket => ({
  number: 3,
  title: "Ticket model",
  spec: 1,
  open: true,
  labels: ["ticket", "ready-for-agent"],
  blockedBy: [2],
  owner: undefined,
  touches
})

describe("parseTouches", () => {
  test("reads backticked keys under ## Touches up to the next heading", () => {
    const body = [
      "## What to build",
      "",
      "- `not:me`",
      "",
      "## Touches",
      "",
      "- `core:ticket`",
      "- `core:touches`",
      "",
      "## Blocked by",
      "",
      "- `after:heading`"
    ].join("\n")
    expect(parseTouches(body)).toEqual(new Set(["core:ticket", "core:touches"]))
  })

  test("accepts a ### heading", () => {
    expect(parseTouches("### Touches\n- `engine:git`\n")).toEqual(new Set(["engine:git"]))
  })

  test("takes a bullet's first word when it has no backticks", () => {
    expect(parseTouches("## Touches\n- renderer:graph, the graph view\n* engine:tracker\n")).toEqual(
      new Set(["renderer:graph", "engine:tracker"])
    )
  })

  test("takes every backticked key on a line, and ignores prose lines", () => {
    const body = "## Touches\nThis ticket edits the round planner.\n- `core:round`, `core:priority`; both\n"
    expect(parseTouches(body)).toEqual(new Set(["core:round", "core:priority"]))
  })

  test("lowercases keys and drops a trailing , . or ;", () => {
    expect(parseTouches("## Touches\n- Core:Ticket,\n- `Core:Round.`\n- engine:git;\n")).toEqual(
      new Set(["core:ticket", "core:round", "engine:git"])
    )
  })

  test("handles CRLF line endings", () => {
    expect(parseTouches("## Touches\r\n- `core:ticket`\r\n## Blocked by\r\n- `x`\r\n")).toEqual(new Set(["core:ticket"]))
  })

  test("no section gives no Touches", () => {
    expect(parseTouches("## What to build\n- `core:ticket`\n")).toBeUndefined()
  })

  test("a section with no keys gives no Touches", () => {
    expect(parseTouches("## Touches\n\nNone yet.\n\n## Blocked by\n- #2\n")).toBeUndefined()
  })

  test("an empty or missing body gives no Touches", () => {
    expect(parseTouches("")).toBeUndefined()
    expect(parseTouches(null)).toBeUndefined()
  })
})

describe("runsAlone", () => {
  test("a ticket with no Touches runs alone", () => {
    expect(runsAlone(ticket(parseTouches("## What to build\nA thing.\n")))).toBe(true)
  })

  test("a ticket whose Touches section has no keys runs alone", () => {
    expect(runsAlone(ticket(parseTouches("## Touches\nTBD\n")))).toBe(true)
  })

  test("a ticket with `shared` runs alone", () => {
    expect(runsAlone(ticket(parseTouches("## Touches\n- `core:ticket`\n- `shared`\n")))).toBe(true)
  })

  test("a ticket with ordinary keys does not run alone", () => {
    expect(runsAlone(ticket(parseTouches("## Touches\n- `core:ticket`\n")))).toBe(false)
  })
})
