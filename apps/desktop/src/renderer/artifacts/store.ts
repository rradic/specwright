import { create } from "zustand"

/** What the artifact panel shows in a tab (#61): an artifact card's file, or a spec or ticket from the tracker. */
export type PanelTab =
  | { readonly kind: "file"; readonly session: string; readonly id: string; readonly path: string }
  | { readonly kind: "item"; readonly number: number }
  /** A project file a problem names (#67), `path` relative to the root, read-only. */
  | { readonly kind: "path"; readonly path: string }

export const panelTabKey = (tab: PanelTab): string =>
  tab.kind === "file" ? `file:${tab.session}:${tab.id}` : tab.kind === "item" ? `item:${tab.number}` : `path:${tab.path}`

/** The artifact panel's tabs in a window: open ones, the active one, and whether it fills the Chat screen. */
export interface ArtifactPanelState {
  readonly tabs: readonly PanelTab[]
  readonly active: string | undefined
  readonly fullscreen: boolean
  /** Activates `tab`, opening it after the others when it is not open yet (the sidebar opens specs and tickets so). */
  open(tab: PanelTab): void
  close(tab: PanelTab): void
  setFullscreen(fullscreen: boolean): void
}

export const initialArtifactPanel = { tabs: [], active: undefined, fullscreen: false } satisfies Partial<ArtifactPanelState>

export const useArtifactPanel = create<ArtifactPanelState>()((set) => ({
  ...initialArtifactPanel,
  open: (tab) =>
    set((s) => {
      const key = panelTabKey(tab)
      return { tabs: s.tabs.some((t) => panelTabKey(t) === key) ? s.tabs : [...s.tabs, tab], active: key }
    }),
  close: (tab) =>
    set((s) => {
      const key = panelTabKey(tab)
      const at = s.tabs.findIndex((t) => panelTabKey(t) === key)
      if (at < 0) return s
      const tabs = s.tabs.filter((_, i) => i !== at)
      const next = tabs[at] ?? tabs[at - 1]
      const active = s.active === key ? (next === undefined ? undefined : panelTabKey(next)) : s.active
      return { tabs, active, fullscreen: tabs.length === 0 ? false : s.fullscreen }
    }),
  setFullscreen: (fullscreen) => set({ fullscreen })
}))
