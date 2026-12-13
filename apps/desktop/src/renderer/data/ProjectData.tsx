import { type QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query"
import { createContext, type ReactNode, useContext, useEffect } from "react"
import { useBridge } from "../bridge/BridgeProvider"
import { applyRunEvent } from "./build"
import { applyChatUpdate, chipChoicesKey } from "./chat"
import { overviewKey } from "./overview"
import { problemsKey } from "./problems"

const ProjectContext = createContext<string | null>(null)

/** The folder of the project this window shows. */
export function useProject(): string {
  const project = useContext(ProjectContext)
  if (project === null) throw new Error("useProject needs a ProjectData above it")
  return project
}

/**
 * A project window's data layer (spec #35, ticket #38): TanStack Query holds the tracker data, the
 * engine's pushed changes are patched straight into its cache, window focus asks the engine to
 * refresh, and a hidden window pauses its polling.
 */
export function ProjectData({ project, client, children }: { project: string; client: QueryClient; children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <ProjectContext.Provider value={project}>
        <EngineSync project={project} />
        {children}
      </ProjectContext.Provider>
    </QueryClientProvider>
  )
}

/** Mounted with the window, not a screen, so no change the engine pushes is missed. */
function EngineSync({ project }: { project: string }) {
  const bridge = useBridge()
  const client = useQueryClient()

  useEffect(
    () =>
      bridge.on("overviewUpdated", (update) => {
        client.setQueryData(overviewKey(project), update)
        // The tracker changed: the specs and tickets the chat offers and the sidebar shows are read again (#59).
        void client.invalidateQueries({ queryKey: chipChoicesKey(project) })
        // Diagnostics and Touches warnings come from the same read (#67).
        void client.invalidateQueries({ queryKey: problemsKey(project) })
      }),
    [bridge, client, project]
  )
  // A hand edit of roles.md or a pulled project.yaml can drift the roles map; Problems shows it even with the Library closed (#79).
  useEffect(
    () => bridge.on("libraryChanged", () => void client.invalidateQueries({ queryKey: problemsKey(project) })),
    [bridge, client, project]
  )
  useEffect(() => bridge.on("chatUpdated", (update) => applyChatUpdate(client, project, update)), [bridge, client, project])
  useEffect(
    () =>
      bridge.on("runEvent", (event) => {
        applyRunEvent(client, project, event)
        // A worker starting, failing or merging, or a run ending, changes the sidebar's ticket states.
        if (event.kind.startsWith("worker.") || event.kind.startsWith("run.")) {
          void client.invalidateQueries({ queryKey: chipChoicesKey(project) })
        }
        // A gate's result or a run's start or end can turn a lane's last gate red or green (#67).
        if (event.kind === "gate.result" || event.kind.startsWith("run.")) void client.invalidateQueries({ queryKey: problemsKey(project) })
      }),
    [bridge, client, project]
  )

  useEffect(() => {
    // A failed refresh or pause leaves the last overview showing; the engine's next read reports its reason.
    const ignore = () => {}
    const onFocus = () => void bridge.refresh(project).catch(ignore)
    const onVisibility = () =>
      void (document.visibilityState === "hidden" ? bridge.pausePolling(project) : bridge.resumePolling(project)).catch(ignore)
    // A window that is already hidden when it mounts (restored minimised) must not poll.
    if (document.visibilityState === "hidden") void bridge.pausePolling(project).catch(ignore)
    window.addEventListener("focus", onFocus)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      window.removeEventListener("focus", onFocus)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [bridge, project])

  return null
}
