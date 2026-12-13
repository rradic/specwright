import { describe, expect, it } from "vitest"
import { engineArgs, toEngineArgs } from "./args"

describe("the engine process's arguments", () => {
  it("read back what main forks it with, behind the runtime's own entries", () => {
    const args = { root: "/repos/my app", pollInterval: 20_000 }
    expect(engineArgs(["/Applications/Specwright.app/x", "/out/main/engine.js", ...toEngineArgs(args)])).toEqual(args)
  })
})
