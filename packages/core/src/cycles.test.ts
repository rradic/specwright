import { describe, expect, test } from "vitest"
import { blockerCycles } from "./index.js"

describe("blockerCycles", () => {
  test("gives each member of a cycle the cycle's path, starting and ending at that member", () => {
    // 2 is blocked by 3, 3 by 4, 4 by 2; 5 waits on the cycle but isn't in it.
    const cycles = blockerCycles([
      { number: 2, blockedBy: [3] },
      { number: 3, blockedBy: [4] },
      { number: 4, blockedBy: [2] },
      { number: 5, blockedBy: [2] }
    ])
    expect(cycles).toEqual(
      new Map([
        [2, [2, 3, 4, 2]],
        [3, [3, 4, 2, 3]],
        [4, [4, 2, 3, 4]]
      ])
    )
  })

  test("a ticket blocked by itself is a cycle of one; unknown blockers and chains are not cycles", () => {
    const cycles = blockerCycles([
      { number: 7, blockedBy: [7] },
      { number: 8, blockedBy: [9, 42] },
      { number: 9, blockedBy: [] }
    ])
    expect(cycles).toEqual(new Map([[7, [7, 7]]]))
  })

  test("a member of two cycles gets the shorter one", () => {
    // 1 ↔ 2, and 1 → 3 → 4 → 1
    const cycles = blockerCycles([
      { number: 1, blockedBy: [3, 2] },
      { number: 2, blockedBy: [1] },
      { number: 3, blockedBy: [4] },
      { number: 4, blockedBy: [1] }
    ])
    expect(cycles.get(1)).toEqual([1, 2, 1])
    expect(cycles.get(3)).toEqual([3, 4, 1, 3])
  })
})
