import type { BridgeHandlers } from "../shared/bridge"

export interface HandlerDeps {
  /** The packaged app's version (`app.getVersion()`). */
  readonly version: string
}

/** One handler per bridge channel; a channel without a handler fails typecheck. */
export function createHandlers(deps: HandlerDeps): BridgeHandlers {
  return {
    appVersion: () => deps.version
  }
}
