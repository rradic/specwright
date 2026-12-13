import { describe, expect, it } from "vitest"
import { lineDiff } from "./line-diff.js"

describe("lineDiff", () => {
  it("marks kept, removed and added lines in order", () => {
    expect(lineDiff("a\nb\nc\n", "a\nB\nc\nd\n")).toEqual([
      { kind: "same", text: "a" },
      { kind: "removed", text: "b" },
      { kind: "added", text: "B" },
      { kind: "same", text: "c" },
      { kind: "added", text: "d" }
    ])
  })

  it("reads a missing file as empty", () => {
    expect(lineDiff(null, "# New\n")).toEqual([{ kind: "added", text: "# New" }])
    expect(lineDiff("x\n", null)).toEqual([{ kind: "removed", text: "x" }])
  })
})
