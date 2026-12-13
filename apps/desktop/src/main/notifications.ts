import { type FinishReason, type LiveRun, noticeFor, noticeRoute, type RunEvent, type RunNotice, type WindowState } from "@specwright/core"
import { type MessageKey, t } from "../renderer/i18n/t"
import type { RunNotification } from "../shared/bridge"

/** Why a run ended, in the words of the Build screen's end-of-run banner. */
const finishText: Record<FinishReason, MessageKey> = {
  done: "build.finish.done",
  "nothing-ready": "build.finish.nothingReady",
  "round-cap": "build.finish.roundCap",
  stopped: "build.finish.stopped",
  "rate-limited": "build.finish.rateLimited",
  "lane-conflict": "build.finish.laneConflict",
  error: "build.finish.error"
}

const pad = (n: number) => String(n).padStart(2, "0")

/** `HH:MM` in the host's time zone. */
const clockTime = (iso: string) => {
  const d = new Date(iso)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** The notice worded as the notification a person reads. */
export function notificationFor(notice: RunNotice): RunNotification {
  const { project, spec } = notice
  const make = (title: string, body: string): RunNotification => ({ project, spec, title, body })
  switch (notice.kind) {
    case "finish": {
      const reason = t(finishText[notice.reason], {
        until: notice.until === undefined ? t("build.finish.rateLimited.later") : clockTime(notice.until)
      })
      return make(t("notify.finish", { spec }), notice.message === undefined ? reason : `${reason} ${notice.message}`)
    }
    case "failed":
      return make(t("notify.failed", { spec, ticket: notice.ticket }), notice.reason)
    case "decision":
      return make(t("notify.decision", { spec, ticket: notice.ticket }), notice.text)
    case "gate":
      return make(t("notify.gate", { spec }), t("notify.gate.body", { lane: notice.lane }))
  }
}

export interface RunNotifierDeps {
  /** The project's window: focused, open but not focused, or closed (its run went on in the background). */
  window(project: string): WindowState
  /** Sends the notification to the project's focused window, as a toast. */
  toast(notification: RunNotification): void
  /** Shows an OS notification; `onClick` runs when it is clicked. */
  show(notification: RunNotification, onClick: () => Promise<void>): void
  /** Opens the project's window, or focuses it when it is open. */
  open(project: string): Promise<void>
  /** Tells the project's open window to open the lane's Build tab. */
  openBuild(project: string, spec: number): void
}

export interface RunNotifier {
  /** A project's run emitted `event`; `run` is that run as it was live before it, if main knew it. */
  notify(project: string, event: RunEvent, run: LiveRun | undefined): void
  /** The lane a clicked notification left for the project's window as it opens, taken once. */
  takeBuildToOpen(project: string): number | null
}

/**
 * Raises run notifications (spec #50, #56): an OS notification only while the project's window is
 * not focused, a toast in it otherwise. A click focuses the window and opens the lane's Build tab;
 * a window the click had to open reads the lane as it loads (`takeBuildToOpen`).
 */
export function createRunNotifier(deps: RunNotifierDeps): RunNotifier {
  const pending = new Map<string, number>()
  const click = async ({ project, spec }: RunNotification) => {
    const open = deps.window(project) !== "closed"
    if (!open) pending.set(project, spec)
    await deps.open(project)
    if (open) deps.openBuild(project, spec)
  }
  return {
    notify(project, event, run) {
      const notice = noticeFor(event, run)
      if (notice === undefined) return
      const notification = notificationFor(notice)
      if (noticeRoute(deps.window(project)) === "toast") deps.toast(notification)
      else deps.show(notification, () => click(notification))
    },
    takeBuildToOpen(project) {
      const spec = pending.get(project) ?? null
      pending.delete(project)
      return spec
    }
  }
}
