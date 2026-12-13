import type { ScreenDefinition } from "../screens/registry"
import { Sessions } from "./Sessions"

/** A 20 px clock with a return arrow: the history of sessions. */
function SessionsIcon() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 12a8 8 0 1 0 2.4-5.7" />
      <path d="M4 4v4h4" />
      <path d="M12 8v4l3 2" />
    </svg>
  )
}

export const sessionsScreen: ScreenDefinition = { id: "sessions", label: "screen.sessions", icon: SessionsIcon, component: Sessions }
