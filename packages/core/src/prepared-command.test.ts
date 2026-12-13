import { describe, expect, it } from "vitest"
import { laneConflictCommand } from "./prepared-command.js"

describe("the prepared command for a lane conflict (#68)", () => {
  it("shows the conflicts of merging the base into the lane, changing nothing", () => {
    expect(laneConflictCommand("spec-50-build", "main")).toBe("git merge-tree --write-tree --name-only spec-50-build main")
  })

  it("quotes a branch name the shell would read otherwise", () => {
    expect(laneConflictCommand("spec-50-build", "release;$x'")).toBe(
      "git merge-tree --write-tree --name-only spec-50-build 'release;$x'\\'''"
    )
  })
})
