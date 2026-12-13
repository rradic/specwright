import { describe, expect, it } from "vitest"
import { engineArgs, engineOptions, GITHUB_TOKEN_ENV, toEngineArgs, toEngineEnv } from "./args"

describe("the engine process's arguments", () => {
  it("read back what main forks it with, behind the runtime's own entries", () => {
    const args = { root: "/repos/my app", pollInterval: 20_000 }
    expect(engineArgs(["/Applications/Specwright.app/x", "/out/main/engine.js", ...toEngineArgs(args)])).toEqual(args)
  })
})

describe("the engine process's GitHub token (#42)", () => {
  it("crosses in the environment, never in argv, and is taken out of it on start", () => {
    const args = { root: "/repos/app", pollInterval: 20_000 }
    const env = toEngineEnv({ PATH: "/usr/bin", [GITHUB_TOKEN_ENV]: "stale" }, "gho_secret")
    const argv = toEngineArgs(args)

    expect(argv.join(" ")).not.toContain("gho_secret")
    expect(engineOptions(argv, env)).toEqual({ ...args, githubToken: "gho_secret" })
    expect(env).toEqual({ PATH: "/usr/bin" })
  })

  it("is absent without a connected account, even when main's own environment had one", () => {
    const env = toEngineEnv({ PATH: "/usr/bin", [GITHUB_TOKEN_ENV]: "stale" }, undefined)
    expect(engineOptions(toEngineArgs({ root: "/r", pollInterval: 1 }), env)).toEqual({ root: "/r", pollInterval: 1 })
  })
})
