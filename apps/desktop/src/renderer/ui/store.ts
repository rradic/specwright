import { create } from "zustand"
import type { ProjectTabs, SessionToOpen, Tab } from "../../shared/bridge"
import type { ScreenId } from "../screens/registry"

export type ActiveScreen = ScreenId | "settings"

/** A tab's key in `screens`; `""` while no tab is active (the project itself). */
export const tabKey = (tab: Tab | undefined): string => (tab === undefined ? "" : `${tab.kind}:${tab.ref}`)

const sameTab = (a: Tab | undefined, b: Tab | undefined) => tabKey(a) === tabKey(b)

/**
 * A window's UI state (spec #35): its project's tabs, the active one, and which screen each tab
 * shows. There is no router; the screen is state.
 */
export interface UiState {
  readonly tabs: readonly Tab[]
  readonly activeTab: Tab | undefined
  /** The screen the user chose per tab key; a tab without one shows the first registered screen. */
  readonly screens: Readonly<Record<string, ActiveScreen>>
  /** Shows `screen` in the active tab. */
  setActiveScreen(screen: ActiveScreen): void
  /** Activates `tab`, opening it after the others when it is not open yet. */
  openTab(tab: Tab): void
  /** Opens the lane's Build tab (a `run` tab whose ref is the spec) and shows the Build screen in it. */
  openBuild(spec: number): void
  /** What the Build screen shows first when it opens on this run: set by a red gate's click in Problems (#67). */
  readonly buildFocus: BuildFocus | undefined
  /** Opens the lane's Build tab on the run's gate output: the Tests filter, and the worker the gate checked. */
  openGateOutput(focus: BuildFocus): void
  /** The Build screen took the focus. */
  clearBuildFocus(): void
  /** The block a session's transcript scrolls to as it shows it: a search hit's, opened from the Sessions screen (#82). */
  readonly revealedBlock: Required<SessionToOpen> | undefined
  /** Asks the session's transcript to scroll to its block `seq`; a session without one clears any earlier ask. */
  revealBlock(to: SessionToOpen): void
  /** The transcript scrolled to the block. */
  clearRevealedBlock(): void
  /** Closes `tab`; closing the active one activates its neighbour, or none once the last is closed. */
  closeTab(tab: Tab): void
  /** Set by the first change the user makes: a restore that arrives later must not overwrite their tabs. */
  readonly tabsChanged: boolean
  /** Replaces the tabs with the project's saved ones. */
  restoreTabs(saved: ProjectTabs): void
}

/** A run's gate output on the Build screen; `ticket` for a merge gate, whose output is its worker's. */
export interface BuildFocus {
  readonly spec: number
  readonly run: string
  readonly ticket?: number
}

export const initialUiState = {
  tabs: [],
  activeTab: undefined,
  screens: {},
  tabsChanged: false,
  buildFocus: undefined,
  revealedBlock: undefined
} satisfies Partial<UiState>

/** The tabs as `saveTabs` stores them. */
export const savedTabs = ({ tabs, activeTab }: Pick<UiState, "tabs" | "activeTab">): ProjectTabs =>
  activeTab === undefined ? { tabs } : { tabs, active: activeTab }

export const useUiStore = create<UiState>()((set) => ({
  ...initialUiState,
  setActiveScreen: (screen) => set((s) => ({ screens: { ...s.screens, [tabKey(s.activeTab)]: screen } })),
  openTab: (tab) => set((s) => ({ tabs: s.tabs.some((t) => sameTab(t, tab)) ? s.tabs : [...s.tabs, tab], activeTab: tab })),
  openBuild: (spec) => {
    const tab: Tab = { kind: "run", ref: String(spec) }
    useUiStore.getState().openTab(tab)
    useUiStore.getState().setActiveScreen("build")
  },
  openGateOutput: (focus) => {
    set({ buildFocus: focus })
    useUiStore.getState().openBuild(focus.spec)
  },
  clearBuildFocus: () => set({ buildFocus: undefined }),
  revealBlock: ({ session, seq }) => set({ revealedBlock: seq === undefined ? undefined : { session, seq } }),
  clearRevealedBlock: () => set({ revealedBlock: undefined }),
  closeTab: (tab) =>
    set((s) => {
      const at = s.tabs.findIndex((t) => sameTab(t, tab))
      if (at < 0) return s
      const tabs = s.tabs.filter((_, i) => i !== at)
      const activeTab = sameTab(s.activeTab, tab) ? (tabs[at] ?? tabs[at - 1]) : s.activeTab
      const { [tabKey(tab)]: _, ...screens } = s.screens
      return { tabs, activeTab, screens }
    }),
  restoreTabs: ({ tabs, active }) =>
    set({ tabs, activeTab: active !== undefined && tabs.some((t) => sameTab(t, active)) ? active : undefined })
}))

/** The screen the active tab shows: the one the user chose, else Chat for a session's tab and Build for a run's (#52). */
export const activeScreenOf = (s: UiState): ActiveScreen | undefined =>
  s.screens[tabKey(s.activeTab)] ?? (s.activeTab?.kind === "session" ? "chat" : s.activeTab?.kind === "run" ? "build" : undefined)
