import { create } from "zustand"
import type { Chip } from "../../shared/bridge"

/**
 * Chips waiting for a session's composer (#66): ⌘I in the terminal panel puts terminal output here
 * for the active session, and its composer takes them as attachments of the next message, unsent.
 */
export type TerminalChip = Chip & { readonly kind: "terminal" }

export interface ComposerInbox {
  readonly waiting: Readonly<Record<string, readonly TerminalChip[]>>
  put(session: string, chip: TerminalChip): void
  /** Takes the session's waiting chips, leaving none. */
  take(session: string): readonly TerminalChip[]
}

export const useComposerInbox = create<ComposerInbox>()((set, get) => ({
  waiting: {},
  put: (session, chip) => set((s) => ({ waiting: { ...s.waiting, [session]: [...(s.waiting[session] ?? []), chip] } })),
  take: (session) => {
    const chips = get().waiting[session] ?? []
    if (chips.length > 0) set((s) => ({ waiting: { ...s.waiting, [session]: [] } }))
    return chips
  }
}))
