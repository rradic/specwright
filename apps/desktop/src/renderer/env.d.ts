import type { Bridge } from "../shared/bridge"

declare global {
  interface Window {
    /** The typed bridge the preload exposes (`shared/bridge.ts`). */
    readonly specwright: Bridge
  }
}
