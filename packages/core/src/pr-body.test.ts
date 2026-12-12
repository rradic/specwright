import { describe, expect, test } from "vitest"
import { type Decision, LOOP_PART, loopPart, unverifiedNotes, withLoopPart } from "./index.js"

const open: Decision = { id: 1, raisedBy: 2, text: "ISO or epoch?", where: "src/a.ts", source: "ADR 1 vs spec", run: "r" }
const closed: Decision = { ...open, id: 2, text: "Answered", closed: { by: "Ada", answer: "ISO", at: "2026-12-12T10:00:00Z" } }

describe("unverifiedNotes", () => {
  test("reads each commit's Unverified section, to a blank line or the next trailer", () => {
    const notes = unverifiedNotes([
      {
        hash: "abc1234",
        subject: "Add hello (#2)",
        body: "Why.\n\nUnverified:\n- GitHub keeps ETags per URL\n- 304 costs no quota\n\nCo-Authored-By: Claude <x>"
      },
      { hash: "def5678", subject: "Plain", body: "No notes here." },
      { hash: "0a1b2c3", subject: "Inline", body: "Unverified: the API caps pages at 100\nSpecwright-Run: r" }
    ])
    expect(notes).toEqual([
      { commit: "abc1234", subject: "Add hello (#2)", notes: ["GitHub keeps ETags per URL", "304 costs no quota"] },
      { commit: "0a1b2c3", subject: "Inline", notes: ["the API caps pages at 100"] }
    ])
  })
})

describe("loopPart", () => {
  const base = {
    spec: { number: 1, title: "Ticket graph" },
    tickets: [
      { number: 2, title: "Read the DAG", closed: true, merged: true },
      { number: 3, title: "Draw it", closed: false, merged: false },
      { number: 4, title: "Dropped by hand", closed: true, merged: false }
    ],
    decisions: [open, closed],
    unverified: [{ commit: "abc1234", subject: "Add hello (#2)", notes: ["304 costs no quota"] }],
    laneEndRed: false
  }

  test("lists merged tickets, open decisions and unverified notes; no Closes while a ticket is open", () => {
    expect(loopPart(base)).toBe(
      [
        LOOP_PART,
        "",
        "Part of #1 (Ticket graph).",
        "",
        "**Merged tickets**",
        "",
        "- #2 Read the DAG",
        "",
        "**Needs your decision**",
        "",
        "- #2 `src/a.ts`: ISO or epoch?\n  Source: ADR 1 vs spec",
        "",
        "**Unverified** (assumptions an agent could not check against a source; confirm before merging)",
        "",
        "- `abc1234` Add hello (#2)\n  - 304 costs no quota",
        "",
        "Merge with a merge commit, so the ticket merges stay visible.",
        ""
      ].join("\n")
    )
  })

  test("closes the spec once every ticket is closed, and opens with a warning when the lane-end gate stayed red", () => {
    const all = loopPart({
      ...base,
      tickets: base.tickets.map((t) => ({ ...t, closed: true, merged: true })),
      decisions: [],
      unverified: [],
      laneEndRed: true
    })
    expect(all.split("\n").slice(0, 3)).toEqual([LOOP_PART, "", "> **Warning**: the lane-end gate is red, even after a fix pass."])
    expect(all).toContain("- #2 Read the DAG\n- #3 Draw it")
    expect(all).not.toContain("Needs your decision")
    expect(all).not.toContain("Unverified")
    expect(all.trimEnd().endsWith("Closes #1")).toBe(true)
  })
})

describe("withLoopPart", () => {
  test("keeps the text above the loop's part and replaces the part", () => {
    const loop = `${LOOP_PART}\n\nnew\n`
    expect(withLoopPart(`Human summary.\n\n${LOOP_PART}\n\nold\n`, loop)).toBe(`Human summary.\n\n${loop}`)
    expect(withLoopPart(undefined, loop)).toBe(loop)
    expect(withLoopPart(`${LOOP_PART}\nold`, loop)).toBe(loop)
  })

  test("a body without the marker is kept whole above the part", () => {
    expect(withLoopPart("Edited by hand.", `${LOOP_PART}\n`)).toBe(`Edited by hand.\n\n${LOOP_PART}\n`)
  })
})
