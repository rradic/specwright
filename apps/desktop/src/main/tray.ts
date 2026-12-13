import { hasLiveRun, type LiveRun } from "@specwright/core"
import { t } from "../renderer/i18n/t"
import { liveRunLabel } from "./live-run-label"

/** What the tray shows: a title for the menu bar and one item per live run, which opens its project. */
export interface TrayMenu {
  readonly title: string
  readonly runs: readonly { readonly label: string; readonly project: string }[]
  /** The last item: quitting, which asks Stop or Keep in background like ⌘Q. */
  readonly quit: string
}

/** The tray exists only while a run is live (ADR 0003, ticket #48): `undefined` with none. */
export function trayMenu(live: readonly LiveRun[]): TrayMenu | undefined {
  if (!hasLiveRun(live)) return undefined
  return {
    title: t(live.length === 1 ? "tray.title.one" : "tray.title.other", { count: live.length }),
    runs: live.map((run) => ({ label: liveRunLabel(run), project: run.project })),
    quit: t("tray.quit")
  }
}
