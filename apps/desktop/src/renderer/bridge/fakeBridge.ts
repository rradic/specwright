import { type Bridge, type ChannelName, createBridge } from "../../shared/bridge"

/** An in-memory implementation per channel; a channel left out rejects when called. */
export type FakeBridgeImpl = { [Name in ChannelName]?: Bridge[Name] }

const defaults: FakeBridgeImpl = {
  appVersion: async () => "0.0.0-fake"
}

/** An in-memory bridge for renderer tests, with `overrides` replacing the default per channel. */
export function createFakeBridge(overrides: FakeBridgeImpl = {}): Bridge {
  const impl: FakeBridgeImpl = { ...defaults, ...overrides }
  return createBridge(async (name, payload) => {
    const call = impl[name] as ((payload: unknown) => Promise<unknown>) | undefined
    if (!call) throw new Error(`The fake bridge has no implementation for "${name}"`)
    return call(payload)
  })
}
