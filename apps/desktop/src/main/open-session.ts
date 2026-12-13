import type { SessionToOpen } from "../shared/bridge"

/** A window: a project's by its folder, or `null` for the window without a project (Welcome). */
export type SessionWindow = string | null

export interface SessionOpenerDeps {
  /** The session's project (`null`: it has none); `undefined` for an unknown session. */
  project(session: string): SessionWindow | undefined
  isOpen(window: SessionWindow): boolean
  /** Opens the window, or focuses it when it is open. */
  open(window: SessionWindow): Promise<void>
  /** Tells an open window to open the session. */
  send(window: SessionWindow, session: SessionToOpen): void
}

export interface SessionOpener {
  /** Opens or focuses the session's window, which opens the session (#81), at its block `seq` when set (#82). */
  open(session: SessionToOpen): Promise<void>
  /** The session an `open` left for the window as it loads, taken once. */
  take(window: SessionWindow): SessionToOpen | null
}

/**
 * Opens a session from the Sessions screen in its own window (#81): its project's, or the window
 * without a project. An open window is told at once; one the open had to create takes the session
 * as it loads, as a clicked run notification's Build tab does (#56).
 */
export function createSessionOpener(deps: SessionOpenerDeps): SessionOpener {
  const pending = new Map<SessionWindow, SessionToOpen>()
  return {
    async open(session) {
      const window = deps.project(session.session)
      if (window === undefined) throw new Error(`No session ${session.session}`)
      const open = deps.isOpen(window)
      if (!open) pending.set(window, session)
      await deps.open(window)
      if (open) deps.send(window, session)
    },
    take(window) {
      const session = pending.get(window) ?? null
      pending.delete(window)
      return session
    }
  }
}
