import type { ScreenDefinition } from "../screens/registry"
import { Overview } from "./Overview"

/** A 20 px grid of four tiles: the project at a glance. */
function OverviewIcon() {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </svg>
  )
}

export const overviewScreen: ScreenDefinition = { id: "overview", label: "screen.overview", icon: OverviewIcon, component: Overview }
