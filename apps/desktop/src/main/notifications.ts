import type { FinishReason, LiveRun, RunEvent } from "@specwright/core"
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

/**
 * The notification a run event raises (spec #50, #56), or `undefined` for none. The engine raises
 * none itself (#19): the desktop maps `run.finish` (with its reason), `worker.failed`,
 * `decision.raised` and a red lane-end `gate.result`, and only for a run started with "Notify me"
 * on. `run` is the event's run as it was live before the event; a run main doesn't know is quiet.
 */
export function notificationFor(event: RunEvent, run: LiveRun | undefined): RunNotification | undefined {
  if (run === undefined || !run.notify) return undefined
  const { project, spec } = run
  const make = (title: string, body: string): RunNotification => ({ project, spec, title, body })
  switch (event.kind) {
    case "run.finish": {
      const reason = t(finishText[event.reason], {
        until: event.until === undefined ? t("build.finish.rateLimited.later") : clockTime(event.until)
      })
      return make(t("notify.finish", { spec }), event.message === undefined ? reason : `${reason} ${event.message}`)
    }
    case "worker.failed":
      return make(t("notify.failed", { spec, ticket: event.ticket }), event.reason)
    case "decision.raised":
      return make(t("notify.decision", { spec, ticket: event.ticket }), event.text)
    case "gate.result":
      return event.gate === "lane-end" && !event.passed
        ? make(t("notify.gate", { spec }), t("notify.gate.body", { lane: event.lane }))
        : undefined
    default:
      return undefined
  }
}

/** A project's window as a notification sees it. */
export type WindowState = "focused" | "blurred" | "closed"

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
      const notification = notificationFor(event, run)
      if (notification === undefined) return
      if (deps.window(project) === "focused") deps.toast(notification)
      else deps.show(notification, () => click(notification))
    },
    takeBuildToOpen(project) {
      const spec = pending.get(project) ?? null
      pending.delete(project)
      return spec
    }
  }
}
