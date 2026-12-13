import type { ScreenDefinition } from "../screens/registry"
import { Library } from "./Library"

/** A 20 px stack of three books: what the agents know. */
function LibraryIcon() {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="4" y="4" width="4" height="16" rx="1" />
      <rect x="10" y="4" width="4" height="16" rx="1" />
      <path d="M15.5 5.5l3.5 -1 2.5 14.5 -3.5 1z" />
    </svg>
  )
}

export const libraryScreen: ScreenDefinition = { id: "library", label: "screen.library", icon: LibraryIcon, component: Library }
