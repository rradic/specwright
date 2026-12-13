import { type ReactNode, useEffect, useState } from "react"
import { useBridge } from "../bridge/BridgeProvider"
import { orderScreens, type ScreenDefinition } from "../screens/registry"
import { Settings } from "../settings/Settings"
import { colors, fonts } from "../theme/tokens"
import { activeScreenOf, useUiStore } from "../ui/store"
import { ActivityBar } from "./ActivityBar"
import { StatusBar } from "./StatusBar"
import { TopBar, type TopBarSlots } from "./TopBar"

export interface ShellProps {
  /** The registered screens; the activity bar shows exactly these, in the prototype's order. */
  readonly screens: readonly ScreenDefinition[]
  readonly slots?: TopBarSlots & { readonly statusStart?: ReactNode; readonly statusEnd?: ReactNode }
  /** Open decisions in the project; the top bar's counter is hidden at zero. */
  readonly decisionsWaiting?: number
  /** Shown instead of the active screen, e.g. onboarding before the project is set up; Settings still opens over it. */
  readonly content?: ReactNode
  /** The set-up project Settings → Project edits; absent before onboarding has written its config. */
  readonly settingsProject?: string | undefined
  /** Banners across the window under the top bar, e.g. "Reconnect needed". */
  readonly banners?: ReactNode
}

/** The window frame from the prototype: top bar, activity bar, the active screen, status bar. */
export function Shell({ screens, slots = {}, decisionsWaiting = 0, content, settingsProject, banners }: ShellProps) {
  const bridge = useBridge()
  const ordered = orderScreens(screens)
  const chosen = useUiStore(activeScreenOf)
  const setActive = useUiStore((s) => s.setActiveScreen)
  const active = chosen ?? ordered[0]?.id
  const [version, setVersion] = useState<string>()

  useEffect(() => {
    let live = true
    void bridge.appVersion().then((v) => {
      if (live) setVersion(v)
    })
    return () => {
      live = false
    }
  }, [bridge])

  // Settings is pinned outside the registry and opens over `content` too.
  const Screen = ordered.find((s) => s.id === active)?.component
  let body: ReactNode = content
  if (active === "settings") {
    body = <Settings project={settingsProject} />
  } else if (Screen && !content) {
    body = <Screen />
  }

  return (
    <div
      style={{
        height: "100%",
        display: "flex",
        flexDirection: "column",
        background: colors.canvas,
        color: colors.text,
        fontFamily: fonts.sans
      }}
    >
      <TopBar slots={slots} decisionsWaiting={decisionsWaiting} />
      {banners}
      <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
        <ActivityBar screens={ordered} active={active} onSelect={setActive} />
        <main style={{ flex: 1, minWidth: 0, overflow: "auto" }}>{body}</main>
      </div>
      <StatusBar start={slots.statusStart} end={slots.statusEnd} version={version} />
    </div>
  )
}
