import { describe, expect, it } from "vitest"
import { t } from "./t"

describe("t", () => {
  it("returns the English text for a key, with its variables filled in", () => {
    expect(t("shell.decisions.waiting.other", { count: 3 })).toBe("3 decisions waiting")
  })

  it("rejects a key missing from en.json at typecheck", () => {
    // @ts-expect-error not a key in en.json
    expect(() => t("shell.nowhere")).toThrow()
  })
})
