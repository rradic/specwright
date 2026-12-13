import { describe, expect, it } from "vitest"
import { blockersFirst, proposalProblems } from "./index.js"

const t = (title: string, blockedBy: number[] = [], blockedByProposed: number[] = []) => ({ title, blockedBy, blockedByProposed })

describe("proposalProblems", () => {
  it("reports a missing blocker, a self-block, a place past the end and a cycle", () => {
    const problems = proposalProblems([t("A", [9], [1]), t("B", [], [5]), t("C", [], [4]), t("D", [], [3])], new Set([9]))
    expect(problems).toEqual([
      'Ticket 1 ("A") is blocked by #9, which doesn\'t exist.',
      'Ticket 1 ("A") is blocked by itself.',
      'Ticket 2 ("B") is blocked by ticket 5, but the proposal has 4.',
      "Tickets 3 → 4 → 3 are in a blocker cycle; none of them could ever start."
    ])
  })
  it("has none for a sound list", () => expect(proposalProblems([t("A"), t("B", [], [1])], new Set())).toEqual([]))
})

describe("blockersFirst", () => {
  it("orders each ticket after its blockers", () => expect(blockersFirst([t("A", [], [2]), t("B")])).toEqual([2, 1]))
  it("is undefined on a cycle", () => expect(blockersFirst([t("A", [], [2]), t("B", [], [1])])).toBeUndefined())
})
