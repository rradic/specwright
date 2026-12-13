import { useEffect, useState } from "react"
import type { RecentProject } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"

/** Recent projects from the app state, newest first; undefined while loading. */
export function useRecentProjects(): readonly RecentProject[] | undefined {
  const bridge = useBridge()
  const [recents, setRecents] = useState<readonly RecentProject[]>()
  useEffect(() => {
    let live = true
    void bridge.recentProjects().then((r) => {
      if (live) setRecents(r)
    })
    return () => {
      live = false
    }
  }, [bridge])
  return recents
}
