import { hasLiveRun, type LiveRun } from "@specwright/core"
import { t } from "../renderer/i18n/t"
import { liveRunLabel } from "./live-run-label"

/** The answer to the quit dialog: stop every live run and quit, or close the windows and keep running. */
export type QuitChoice = "stop" | "keep"

export interface QuitGuardDeps {
  readonly live: () => readonly LiveRun[]
  /** Shows the quit dialog (`quitDialog`) over the live runs. */
  readonly ask: (live: readonly LiveRun[]) => Promise<QuitChoice>
  /** Stops every live run; settles once none is live (`ProjectEngines.stopRuns`). */
  readonly stopRuns: () => Promise<void>
  readonly closeWindows: () => void
  /** Quits the app again (`app.quit()`); the guard lets this one through. */
  readonly quit: () => void
  /** How long Stop waits for the runs to end before it quits anyway. */
  readonly stopTimeoutMs: number
}

export interface QuitGuard {
  /** Main asks on `before-quit`: false means prevent this quit, as the guard asks or stops runs first. */
  mayQuit(): boolean
}

/** ⌘Q with a live run asks Stop or Keep in background (spec #35, ticket #48); without one it quits. */
export function createQuitGuard(deps: QuitGuardDeps): QuitGuard {
  let allowed = false
  let asking = false
  const stopThenQuit = async () => {
    await Promise.race([deps.stopRuns(), new Promise((resolve) => setTimeout(resolve, deps.stopTimeoutMs))])
    allowed = true
    deps.quit()
  }
  return {
    mayQuit() {
      const live = deps.live()
      if (allowed || !hasLiveRun(live)) return true
      if (asking) return false
      asking = true
      void deps.ask(live).then(async (choice) => {
        if (choice === "keep") {
          asking = false
          deps.closeWindows()
          return
        }
        await stopThenQuit()
      })
      return false
    }
  }
}

/** The quit dialog's text: Stop is the first button, Keep in background the second. */
export function quitDialog(live: readonly LiveRun[]): { message: string; detail: string; buttons: [string, string] } {
  return {
    message: t(live.length === 1 ? "quit.liveRuns.message.one" : "quit.liveRuns.message.other", { count: live.length }),
    detail: t("quit.liveRuns.detail", { runs: live.map(liveRunLabel).join("\n") }),
    buttons: [t("quit.liveRuns.stop"), t("quit.liveRuns.keep")]
  }
}
