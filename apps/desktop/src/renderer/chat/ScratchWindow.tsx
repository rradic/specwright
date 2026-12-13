import { type QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query"
import { type ReactNode, useEffect, useState } from "react"
import type { SessionListItem, SessionToOpen } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { applyChatUpdate, chatModelKey, chatSessionsKey, useChatModel, useChatSessions } from "../data/chat"
import { t } from "../i18n/t"
import { WelcomeLibrary } from "../library/Library"
import { reasonOf } from "../reasonOf"
import { colors, fonts } from "../theme/tokens"
import { useUiStore } from "../ui/store"
import { SessionPane } from "./Chat"
import { newButton, note, Sessions } from "./Sidebar"

/**
 * The window without a project (spec #50, ticket #63): the sessions without a project beside
 * `children` (Welcome). Such a session runs in its own scratch folder, with no chips and no Build:
 * this window has no project, so it has neither the attach menu nor the Build screen. "Make a
 * project from this session" in its header moves it into a project. "Library" shows the Library of
 * global items, their inclusion for these sessions (#80).
 */
export function ScratchWindow({ client, children }: { client: QueryClient; children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <ScratchSync />
      <ScratchLayout>{children}</ScratchLayout>
    </QueryClientProvider>
  )
}

/** Patches the chat's pushed updates for sessions without a project into the cache. */
function ScratchSync() {
  const bridge = useBridge()
  const client = useQueryClient()
  useEffect(() => bridge.on("chatUpdated", (update) => applyChatUpdate(client, null, update)), [bridge, client])
  return null
}

function ScratchLayout({ children }: { children: ReactNode }) {
  const bridge = useBridge()
  const client = useQueryClient()
  const { data } = useChatSessions(null)
  const [active, setActive] = useState<string>()
  /** What shows while no session is open: Welcome, or the Library of global items (#80). */
  const [page, setPage] = useState<"welcome" | "library">("welcome")
  const [notice, setNotice] = useState<string>()
  // Loaded with the window, so the agent picker's choice is known before the first session.
  useChatModel()
  // A project window's Sessions screen opened a session without a project here (#81): live, or as this window loaded.
  useEffect(() => {
    let live = true
    const show = (to: SessionToOpen) => {
      useUiStore.getState().revealBlock(to)
      setActive(to.session)
    }
    const off = bridge.on("openSession", show)
    void bridge
      .takeSessionToOpen(null)
      .then((to) => {
        if (live && to !== null) show(to)
      })
      .catch(() => {})
    return () => {
      live = false
      off()
    }
  }, [bridge])
  // A session moved into a project leaves this window's list, and with it the pane.
  const shown = active !== undefined && (data === undefined || data.some((item) => item.session.id === active)) ? active : undefined

  const newSession = async () => {
    setNotice(undefined)
    const model = client.getQueryData<string>(chatModelKey)
    try {
      const session = await bridge.chatCreate(model === undefined ? { project: null } : { project: null, model })
      client.setQueryData<readonly SessionListItem[]>(chatSessionsKey(null), (list) =>
        list === undefined || list.some((item) => item.session.id === session.id)
          ? list
          : [{ session, status: { working: false, queued: [] } }, ...list]
      )
      setActive(session.id)
    } catch (e) {
      setNotice(t("chat.notCreated", { reason: reasonOf(e) }))
    }
  }

  return (
    <div style={{ height: "100%", display: "flex", minHeight: 0, background: colors.canvas, color: colors.text, fontFamily: fonts.sans }}>
      <nav
        aria-label={t("scratch.label")}
        style={{
          width: 248,
          flex: "0 0 auto",
          display: "flex",
          flexDirection: "column",
          gap: 12,
          padding: 12,
          overflow: "auto",
          borderRight: `1px solid ${colors.border}`
        }}
      >
        <button
          type="button"
          aria-current={shown === undefined && page === "welcome" ? "page" : undefined}
          onClick={() => {
            setActive(undefined)
            setPage("welcome")
          }}
          style={newButton}
        >
          {t("scratch.projects")}
        </button>
        <button
          type="button"
          aria-current={shown === undefined && page === "library" ? "page" : undefined}
          onClick={() => {
            setActive(undefined)
            setPage("library")
          }}
          style={newButton}
        >
          {t("scratch.library")}
        </button>
        <button type="button" onClick={() => void newSession()} style={newButton}>
          {t("chat.sidebar.new")}
        </button>
        {notice ? (
          <p role="alert" style={note}>
            {notice}
          </p>
        ) : null}
        <Sessions project={null} active={shown} onOpen={setActive} />
      </nav>
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", minHeight: 0 }}>
        {shown === undefined ? (
          page === "library" ? (
            <WelcomeLibrary />
          ) : (
            children
          )
        ) : (
          <section aria-label={t("chat.label")} style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", minHeight: 0 }}>
            <SessionPane key={shown} id={shown} />
          </section>
        )}
      </div>
    </div>
  )
}
