/**
 * The one typed bridge between the renderer and the main process (CODING_STANDARDS, Boundaries 4).
 *
 * Every channel is declared once, in `channels`, with its payload and result types. The preload
 * exposes it as `window.specwright` and main registers its handlers from the same map, so adding a
 * channel means adding one line here and one handler in `main/handlers.ts`; the preload, the
 * renderer and the fake bridge pick it up from the types.
 */

/** A channel's payload and result types; the value carries no data at runtime. */
export interface Channel<Payload, Result> {
  readonly payload?: Payload
  readonly result?: Result
}

const channel = <Payload = undefined, Result = undefined>(): Channel<Payload, Result> => ({})

export const channels = {
  /** The running app's version, as packaged. */
  appVersion: channel<undefined, string>()
}

export type Channels = typeof channels
export type ChannelName = keyof Channels
export type PayloadOf<Name extends ChannelName> = Channels[Name] extends Channel<infer P, unknown> ? P : never
export type ResultOf<Name extends ChannelName> = Channels[Name] extends Channel<unknown, infer R> ? R : never

type Call<P, R> = [P] extends [undefined] ? () => Promise<R> : (payload: P) => Promise<R>

/** What the renderer sees as `window.specwright`: one method per channel. */
export type Bridge = { readonly [Name in ChannelName]: Call<PayloadOf<Name>, ResultOf<Name>> }

/** What main registers: one handler per channel, taking the payload and returning the result. */
export type BridgeHandlers = {
  readonly [Name in ChannelName]: [PayloadOf<Name>] extends [undefined]
    ? () => ResultOf<Name> | Promise<ResultOf<Name>>
    : (payload: PayloadOf<Name>) => ResultOf<Name> | Promise<ResultOf<Name>>
}

export const channelNames = Object.keys(channels) as ChannelName[]

/** The IPC channel a bridge channel travels on, shared by the preload and main. */
export const ipcChannel = (name: ChannelName): string => `specwright:${name}`

/** The key the preload exposes the bridge under, as `window[bridgeKey]`. */
export const bridgeKey = "specwright"

/** Builds a bridge whose every method forwards its channel name and payload to `invoke`. */
export function createBridge(invoke: (name: ChannelName, payload: unknown) => Promise<unknown>): Bridge {
  return Object.fromEntries(channelNames.map((name) => [name, (payload?: unknown) => invoke(name, payload)])) as Bridge
}

/** Registers every handler under its IPC channel; `handle` is `ipcMain.handle` in the app. */
export function registerHandlers(
  handlers: BridgeHandlers,
  handle: (ipcName: string, listener: (payload: unknown) => unknown) => void
): void {
  for (const name of channelNames) {
    const handler = handlers[name] as (payload: unknown) => unknown
    handle(ipcChannel(name), (payload) => handler(payload))
  }
}
