import { useQuery } from "@tanstack/react-query"
import type { SandboxStatus } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"

/** The query key of a project's sandbox status; a built image invalidates it. */
export const sandboxKey = (project: string) => ["sandbox", project] as const

/** The set-up project's sandbox: its runtime installed, running, and holding the current Dockerfile's image. Rechecked on window focus. */
export function useSandboxStatus(project: string) {
  const bridge = useBridge()
  return useQuery<SandboxStatus>({
    queryKey: sandboxKey(project),
    queryFn: () => bridge.sandboxStatus({ project, answers: {} }),
    // A runtime that isn't there fails the same way on every retry; the reason shows at once.
    retry: false
  })
}
