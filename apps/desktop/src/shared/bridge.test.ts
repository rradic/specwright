import { describe, expect, it } from "vitest"
import { createHandlers, type HandlerDeps } from "../main/handlers"
import { type BridgeHandlers, createBridge, registerHandlers } from "./bridge"

/** Wires a bridge to handlers the way preload and main do, with a map standing in for IPC. */
function wire(handlers: BridgeHandlers) {
  const listeners = new Map<string, (payload: unknown) => unknown>()
  registerHandlers(handlers, (name, listener) => listeners.set(name, listener))
  const ipcNames = [...listeners.keys()]
  const bridge = createBridge(async (name, payload) => {
    const listener = listeners.get(`specwright:${name}`)
    if (!listener) throw new Error(`no handler on specwright:${name}`)
    return listener(payload)
  })
  return { bridge, ipcNames }
}

const deps = (overrides: Partial<HandlerDeps> = {}): HandlerDeps => ({
  version: "1.4.0",
  appState: { recentProjects: () => [] },
  describeProject: async (path) => ({ path, name: "app", source: "unset" }),
  windows: { open: async () => {}, openFolder: async () => {} },
  setup: {
    view: async () => {
      throw new Error("no view in this test")
    },
    apply: async () => {}
  },
  ...overrides
})

describe("the typed bridge", () => {
  it("carries the app version from main's handler to the renderer's call", async () => {
    const { bridge } = wire(createHandlers(deps()))

    expect(await bridge.appVersion()).toBe("1.4.0")
  })

  it("registers every channel on its own specwright: IPC name", () => {
    const { ipcNames } = wire(createHandlers(deps()))

    expect(ipcNames).toEqual([
      "specwright:appVersion",
      "specwright:recentProjects",
      "specwright:openProject",
      "specwright:openFolder",
      "specwright:projectInfo",
      "specwright:onboarding",
      "specwright:applyOnboarding"
    ])
  })

  it("hands openProject's folder to the project windows", async () => {
    const opened: string[] = []
    const { bridge } = wire(
      createHandlers(
        deps({
          windows: {
            open: async (path) => {
              opened.push(path)
            },
            openFolder: async () => {}
          }
        })
      )
    )

    await bridge.openProject("/repos/app")

    expect(opened).toEqual(["/repos/app"])
  })

  it("rejects a mismatched payload or result at typecheck", () => {
    const { bridge } = wire(createHandlers(deps()))
    // @ts-expect-error appVersion takes no payload
    void bridge.appVersion("x")
    // @ts-expect-error a handler must return the channel's result type
    const wrong: BridgeHandlers = { appVersion: () => 42 }
    // @ts-expect-error every channel needs a handler
    const missing: BridgeHandlers = {}
    expect([wrong, missing]).toHaveLength(2)
  })
})
