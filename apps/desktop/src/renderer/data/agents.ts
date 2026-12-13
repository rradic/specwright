import { useQuery } from "@tanstack/react-query"
import { useBridge } from "../bridge/BridgeProvider"

/** Whether the agents Specwright drives are installed; read again when the window gets focus. */
export function useAgents() {
  const bridge = useBridge()
  return useQuery({ queryKey: ["agents"], queryFn: () => bridge.agents() })
}
