import { create } from "zustand"
import type { ScreenId } from "../screens/registry"

export type ActiveScreen = ScreenId | "settings"

/** A window's UI state (spec #35): which screen shows. There is no router; the screen is state. */
export interface UiState {
  /** The screen the user chose; until then the shell shows the first registered one. */
  readonly activeScreen: ActiveScreen | undefined
  setActiveScreen(screen: ActiveScreen): void
}

export const useUiStore = create<UiState>()((set) => ({
  activeScreen: undefined,
  setActiveScreen: (activeScreen) => set({ activeScreen })
}))
