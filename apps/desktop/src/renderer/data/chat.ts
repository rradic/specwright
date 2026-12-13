import { keepPreviousData, type QueryClient, useQuery } from "@tanstack/react-query"
import { type ChatUpdate, type SessionHistoryQuery, type SessionListItem, type SessionView, sessionOf } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"

/** The sessions of a project, or (`null`) those without one. */
export const chatSessionsKey = (project: string | null) => ["chatSessions", project] as const
export const chatModelKey = ["chatModel"] as const
export const chipChoicesKey = (project: string) => ["chipChoices", project] as const
export const chatSessionKey = (session: string) => ["chatSession", session] as const
/** The Sessions screen's list and facets (#81), one entry per query. */
export const sessionHistoryKey = (query?: SessionHistoryQuery) =>
  query === undefined ? (["sessionHistory"] as const) : (["sessionHistory", query] as const)
export const chatArtifactKey = (session: string, id?: string) =>
  id === undefined ? (["chatArtifact", session] as const) : (["chatArtifact", session, id] as const)

/** An artifact card's file now, against its snapshot (#61); read again whenever the agent writes a file in the session. */
export function useArtifact(session: string, id: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: chatArtifactKey(session, id), queryFn: () => bridge.chatArtifact({ session, id }) })
}

/** The model a new session starts on: the agent picker's choice (#59). */
export function useChatModel() {
  const bridge = useBridge()
  return useQuery({ queryKey: chatModelKey, queryFn: () => bridge.chatModel() })
}

/**
 * The project's specs with their tickets and states, ADRs and glossary: the composer's attach menu
 * and the sidebar's spec tree (#59). Read again whenever the engine pushes a fresh overview.
 */
export function useChipChoices(project: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: chipChoicesKey(project), queryFn: () => bridge.chipChoices(project) })
}

/** The project's sessions (`null`: those without one) with their status, most recently updated first. */
export function useChatSessions(project: string | null) {
  const bridge = useBridge()
  return useQuery({ queryKey: chatSessionsKey(project), queryFn: () => bridge.chatSessions(project) })
}

/** The Sessions screen's sessions and facet counts for a filter and facets (#81); read again when a session is created, renamed or moved. */
export function useSessionHistory(query: SessionHistoryQuery) {
  const bridge = useBridge()
  // The list and facets stay while another filter's are read, so a facet clicked does not vanish.
  return useQuery({
    queryKey: sessionHistoryKey(query),
    queryFn: () => bridge.sessionHistory(query),
    placeholderData: keepPreviousData,
    // Another project's updates go to its own window only, so a list across projects is read again now and then.
    refetchInterval: query.scope === "project" ? false : 5000
  })
}

/** A session's stored blocks and status; the chat's pushed updates are patched in by `applyChatUpdate`. */
export function useChatSession(session: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: chatSessionKey(session), queryFn: () => bridge.chatSession(session) })
}

/**
 * Patches a pushed update into the cache: a block after the last one shown, a status, a session
 * created or renamed. A session whose view is still loading is read again, so a block pushed
 * while it loaded is not lost.
 */
export function applyChatUpdate(client: QueryClient, project: string | null, update: ChatUpdate): void {
  const id = sessionOf(update)
  // The agent wrote a file, or a card was decided (Discard changes the disk): its file is read again.
  if (update.kind === "artifact" || (update.kind === "event" && update.event.block.kind === "artifact-decision")) {
    void client.invalidateQueries({ queryKey: chatArtifactKey(id) })
    if (update.kind === "artifact") return
  }
  const key = chatSessionKey(id)
  if (client.getQueryData(key) === undefined) {
    if (client.getQueryState(key) !== undefined) void client.invalidateQueries({ queryKey: key })
  } else {
    client.setQueryData<SessionView>(key, (view) => {
      if (view === undefined) return view
      switch (update.kind) {
        case "event": {
          const last = view.events.at(-1)?.seq ?? 0
          return update.event.seq > last ? { ...view, events: [...view.events, update.event] } : view
        }
        case "status":
          return { ...view, status: update.status }
        case "session":
        case "moved":
          return { ...view, session: update.session }
      }
    })
  }
  // A block adds refs and a new last line; a session or move changes the title or project.
  if (update.kind !== "status") void client.invalidateQueries({ queryKey: sessionHistoryKey() })
  // A session without a project is told to every window; only this project's join its list.
  if (update.kind === "event" || (update.kind === "session" && update.session.project !== project)) return
  client.setQueryData<readonly SessionListItem[]>(chatSessionsKey(project), (list) => {
    if (list === undefined) return list
    // A session moved into another project leaves this list (#63).
    if (update.kind === "moved" && update.session.project !== project) return list.filter((item) => item.session.id !== id)
    if (update.kind === "status") return list.map((item) => (item.session.id === id ? { ...item, status: update.status } : item))
    const known = list.some((item) => item.session.id === id)
    return known
      ? list.map((item) => (item.session.id === id ? { ...item, session: update.session } : item))
      : [{ session: update.session, status: { working: false, queued: [] } }, ...list]
  })
}
