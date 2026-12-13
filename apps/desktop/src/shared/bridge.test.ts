import { describe, expect, it } from "vitest"
import { createHandlers } from "../main/handlers"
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

describe("the typed bridge", () => {
  it("carries the app version from main's handler to the renderer's call", async () => {
    const { bridge } = wire(createHandlers({ version: "1.4.0" }))

    expect(await bridge.appVersion()).toBe("1.4.0")
  })

  it("registers every channel on its own specwright: IPC name", () => {
    const { ipcNames } = wire(createHandlers({ version: "1.4.0" }))

    expect(ipcNames).toEqual(["specwright:appVersion"])
  })

  it("rejects a mismatched payload or result at typecheck", () => {
    const { bridge } = wire(createHandlers({ version: "1.4.0" }))
    // @ts-expect-error appVersion takes no payload
    void bridge.appVersion("x")
    // @ts-expect-error a handler must return the channel's result type
    const wrong: BridgeHandlers = { appVersion: () => 42 }
    // @ts-expect-error every channel needs a handler
    const missing: BridgeHandlers = {}
    expect([wrong, missing]).toHaveLength(2)
  })
})
