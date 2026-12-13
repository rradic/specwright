import { create } from "zustand"
import type { Chip } from "../../shared/bridge"

/**
 * Chips waiting for a session's composer (#66): ⌘I in the terminal panel puts terminal output here
 * for the active session, the Library's "Elaborate with /grill-with-docs" an ADR (#73), and its
 * composer takes them as attachments of the next message, unsent.
 */
export type TerminalChip = Chip & { readonly kind: "terminal" }

/** A chip waiting for a composer, with the label its chip row shows. */
export interface WaitingChip {
  readonly chip: Chip
  readonly label: string
}

export interface ComposerInbox {
  readonly waiting: Readonly<Record<string, readonly WaitingChip[]>>
  put(session: string, chip: TerminalChip): void
  /** Any chip, labelled: an ADR for a session the Library starts (#73). */
  attach(session: string, chip: Chip, label: string): void
  /** Takes the session's waiting chips, leaving none. */
  take(session: string): readonly WaitingChip[]
  /** Text typed for a session's composer but not sent (#84): a skill the command palette started the session with. */
  readonly drafts: Readonly<Record<string, string>>
  putDraft(session: string, text: string): void
  /** Takes the session's draft, leaving none. */
  takeDraft(session: string): string | undefined
}

export const useComposerInbox = create<ComposerInbox>()((set, get) => ({
  waiting: {},
  drafts: {},
  putDraft: (session, text) => set((s) => ({ drafts: { ...s.drafts, [session]: text } })),
  takeDraft: (session) => {
    const draft = get().drafts[session]
    if (draft !== undefined) {
      set((s) => {
        const { [session]: _, ...drafts } = s.drafts
        return { drafts }
      })
    }
    return draft
  },
  put: (session, chip) => get().attach(session, chip, chip.label),
  attach: (session, chip, label) =>
    set((s) => ({ waiting: { ...s.waiting, [session]: [...(s.waiting[session] ?? []), { chip, label }] } })),
  take: (session) => {
    const chips = get().waiting[session] ?? []
    if (chips.length > 0) set((s) => ({ waiting: { ...s.waiting, [session]: [] } }))
    return chips
  }
}))
