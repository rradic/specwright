import { describe, expect, test } from "vitest"
import { idleFinish } from "./index.js"

const idle = { going: 0, round: 1, maxRounds: 12, waiting: 0, failed: 0 }

describe("idleFinish", () => {
  test("nothing going, waiting or failed: done", () => {
    expect(idleFinish(idle)).toBe("done")
  })
  test("a ticket still waiting: nothing-ready", () => {
    expect(idleFinish({ ...idle, waiting: 1 })).toBe("nothing-ready")
  })
  test("a ticket failed this run: nothing-ready", () => {
    expect(idleFinish({ ...idle, failed: 2 })).toBe("nothing-ready")
  })
  test("tickets going within the cap: play the round", () => {
    expect(idleFinish({ ...idle, going: 2, round: 12 })).toBeUndefined()
  })
  test("tickets going past the cap: round-cap", () => {
    expect(idleFinish({ ...idle, going: 1, round: 13 })).toBe("round-cap")
  })
  test("nothing going past the cap: done, not round-cap", () => {
    expect(idleFinish({ ...idle, round: 13 })).toBe("done")
  })
})
