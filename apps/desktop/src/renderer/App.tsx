import type { Bridge } from "../shared/bridge"
import { BridgeProvider } from "./bridge/BridgeProvider"
import { registeredScreens } from "./screens/registry"
import { Shell } from "./shell/Shell"

export function App({ bridge }: { bridge: Bridge }) {
  return (
    <BridgeProvider bridge={bridge}>
      <Shell screens={registeredScreens} />
    </BridgeProvider>
  )
}
