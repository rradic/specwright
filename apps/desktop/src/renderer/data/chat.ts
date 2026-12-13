import { type QueryClient, useQuery } from "@tanstack/react-query"
import type { ChatUpdate, SessionListItem, SessionView } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"

export const chatSessionsKey = (project: string) => ["chatSessions", project] as const
export const chatSessionKey = (session: string) => ["chatSession", session] as const

/** The project's sessions with their status, most recently updated first. */
export function useChatSessions(project: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: chatSessionsKey(project), queryFn: () => bridge.chatSessions(project) })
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
export function applyChatUpdate(client: QueryClient, project: string, update: ChatUpdate): void {
  const id = update.kind === "event" ? update.event.session : update.kind === "status" ? update.session : update.session.id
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
          return { ...view, session: update.session }
      }
    })
  }
  // A session without a project is told to every window; only this project's join its list.
  if (update.kind === "event" || (update.kind === "session" && update.session.project !== project)) return
  client.setQueryData<readonly SessionListItem[]>(chatSessionsKey(project), (list) => {
    if (list === undefined) return list
    if (update.kind === "status") return list.map((item) => (item.session.id === id ? { ...item, status: update.status } : item))
    const known = list.some((item) => item.session.id === id)
    return known
      ? list.map((item) => (item.session.id === id ? { ...item, session: update.session } : item))
      : [{ session: update.session, status: { working: false, queued: [] } }, ...list]
  })
}
