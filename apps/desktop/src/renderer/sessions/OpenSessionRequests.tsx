import { useEffect, useState } from "react"
import type { ProjectTabs } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { changeTabs } from "../shell/changeTabs"
import { useUiStore } from "../ui/store"

/**
 * Opens the sessions another window's Sessions screen sent here (#81) in their tabs: told live by
 * `openSession`, or, when that opened this window, taken as it loads. Shows why a tab was not saved.
 */
export function OpenSessionRequests({ project }: { project: string }) {
  const bridge = useBridge()
  const [notice, setNotice] = useState<string>()
  useEffect(() => {
    let live = true
    const open = (id: string, saved?: ProjectTabs) =>
      void changeTabs(bridge, project, (ui) => {
        if (saved !== undefined) ui.restoreTabs(saved)
        ui.openTab({ kind: "session", ref: id })
      }).then((e) => {
        if (live) setNotice(e === undefined ? undefined : t("shell.tabs.notSaved", { reason: reasonOf(e) }))
      })
    const off = bridge.on("openSession", (id) => open(id))
    // A window this open made reads its saved tabs too: they come back beside the session, not replaced by it.
    void Promise.all([bridge.takeSessionToOpen(project), bridge.tabs(project)])
      .then(([id, saved]) => {
        if (live && id !== null) open(id, useUiStore.getState().tabsChanged ? undefined : saved)
      })
      .catch(() => {})
    return () => {
      live = false
      off()
    }
  }, [bridge, project])
  return notice === undefined ? null : <p role="alert">{notice}</p>
}
