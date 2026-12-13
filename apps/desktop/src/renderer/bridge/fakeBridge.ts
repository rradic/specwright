import {
  type Bridge,
  type BridgeHandlers,
  type ChannelName,
  channelNames,
  createBridge,
  type EventName,
  type EventPayloadOf,
  eventChannel,
  ipcChannel,
  registerHandlers
} from "../../shared/bridge"

/** An in-memory implementation per channel; a channel left out rejects when called. */
export type FakeBridgeImpl = { [Name in ChannelName]?: Bridge[Name] }

/** The fake bridge, with `emit` standing in for main sending the window an event. */
export type FakeBridge = Bridge & {
  emit<Name extends EventName>(name: Name, payload: EventPayloadOf<Name>): void
}

const defaults: FakeBridgeImpl = {
  appVersion: async () => "0.0.0-fake",
  // A project window with no saved tabs, whose changes save.
  tabs: async () => ({ tabs: [] }),
  saveTabs: async () => undefined,
  // No recent projects, for the picker every project window carries.
  recentProjects: async () => [],
  // A project with no chat sessions yet.
  chatSessions: async () => [],
  // A project with no specs, ADRs or glossary to show or attach.
  chipChoices: async () => ({ specs: [], adrs: [] }),
  // A project with nothing in its Problems tab.
  problems: async () => [],
  // New sessions start on Opus, as the engine's default.
  chatModel: async () => "claude-opus-5-5",
  // No run live in the project.
  liveRuns: async () => [],
  // No clicked notification waits for the window.
  takeBuildToOpen: async () => null,
  // No other window's Sessions screen opened a session here.
  takeSessionToOpen: async () => null
}

/**
 * An in-memory bridge for renderer tests, with `overrides` replacing the default per channel. Calls
 * cross `registerHandlers` and `createBridge` as in the app, with a map for IPC: a failing
 * implementation reaches the caller as a `BridgeError` with its message, as main's would.
 */
export function createFakeBridge(overrides: FakeBridgeImpl = {}): FakeBridge {
  const impl: FakeBridgeImpl = { ...defaults, ...overrides }
  const handlers = Object.fromEntries(
    channelNames.map((name) => [
      name,
      (payload: unknown) => {
        const call = impl[name] as ((payload: unknown) => Promise<unknown>) | undefined
        if (!call) throw new Error(`The fake bridge has no implementation for "${name}"`)
        return call(payload)
      }
    ])
  ) as BridgeHandlers
  const ipc = new Map<string, (payload: unknown) => unknown>()
  registerHandlers(handlers, (ipcName, listener) => ipc.set(ipcName, listener))
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  const bridge = createBridge(
    async (name, payload) => ipc.get(ipcChannel(name))?.(payload),
    (ipcName, listener) => {
      const set = listeners.get(ipcName) ?? new Set()
      listeners.set(ipcName, set)
      set.add(listener)
      return () => set.delete(listener)
    }
  )
  return {
    ...bridge,
    emit(name, payload) {
      for (const l of listeners.get(eventChannel(name)) ?? []) l(payload)
    }
  }
}
