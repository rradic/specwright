import { createContext, type ReactNode, useContext } from "react"
import type { Bridge } from "../../shared/bridge"

const BridgeContext = createContext<Bridge | null>(null)

/** Hands the bridge to the tree: `window.specwright` in the app, a fake in tests. */
export function BridgeProvider({ bridge, children }: { bridge: Bridge; children: ReactNode }) {
  return <BridgeContext.Provider value={bridge}>{children}</BridgeContext.Provider>
}

export function useBridge(): Bridge {
  const bridge = useContext(BridgeContext)
  if (!bridge) throw new Error("useBridge needs a BridgeProvider above it")
  return bridge
}
