import type { Bridge } from "../../shared/bridge"
import { savedTabs, type UiState, useUiStore } from "../ui/store"

/**
 * Applies a change to the project's tabs, then saves them; a failed save reads the saved ones back
 * (CODING_STANDARDS, Actions 1). Resolves with the failure, or undefined once saved.
 */
export async function changeTabs(bridge: Bridge, project: string, apply: (s: UiState) => void): Promise<unknown> {
  useUiStore.setState({ tabsChanged: true })
  const before = savedTabs(useUiStore.getState())
  apply(useUiStore.getState())
  try {
    await bridge.saveTabs({ project, tabs: savedTabs(useUiStore.getState()) })
    return undefined
  } catch (e) {
    useUiStore.getState().restoreTabs(await bridge.tabs(project).catch(() => before))
    return e
  }
}
