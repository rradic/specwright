import { useQuery } from "@tanstack/react-query"
import { BridgeError, ENGINE_EXITED, type OverviewUpdate } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"

/** The query key of a project's overview; the engine's pushed updates land under it too. */
export const overviewKey = (project: string) => ["overview", project] as const

/**
 * The project's overview as the engine last read it, or the reason it couldn't: a failed read is
 * data, the same shape the engine pushes, so a pushed failure and a failed call show alike.
 */
export function useOverview(project: string) {
  const bridge = useBridge()
  return useQuery<OverviewUpdate>({
    queryKey: overviewKey(project),
    queryFn: () =>
      bridge.overview(project).then(
        (overview) => ({ ok: true, overview }),
        (e: unknown): OverviewUpdate =>
          e instanceof BridgeError && e.tag === ENGINE_EXITED
            ? { ok: false, kind: "engineExited", code: Number(e.message) }
            : { ok: false, reason: e instanceof Error ? e.message : String(e) }
      )
  })
}
