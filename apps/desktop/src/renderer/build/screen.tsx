import type { ScreenDefinition } from "../screens/registry"
import { Build } from "./Build"

/** A 20 px play triangle in a frame: a run playing. */
function BuildIcon() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    >
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M10 9l5 3-5 3z" />
    </svg>
  )
}

export const buildScreen: ScreenDefinition = { id: "build", label: "screen.build", icon: BuildIcon, component: Build }
