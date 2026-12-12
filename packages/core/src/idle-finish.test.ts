import { describe, expect, test } from "vitest"
import { idleFinish } from "./index.js"

describe("idleFinish", () => {
  test("nothing waiting and nothing failed: done", () => {
    expect(idleFinish({ waiting: 0, failed: 0 })).toBe("done")
  })
  test("a ticket still waiting: nothing-ready", () => {
    expect(idleFinish({ waiting: 1, failed: 0 })).toBe("nothing-ready")
  })
  test("a ticket failed this run: nothing-ready", () => {
    expect(idleFinish({ waiting: 0, failed: 2 })).toBe("nothing-ready")
  })
})
