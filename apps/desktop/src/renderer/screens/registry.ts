import type { ComponentType } from "react"
import { buildScreen } from "../build/screen"
import { chatScreen } from "../chat/screen"
import type { MessageKey } from "../i18n/t"
import { libraryScreen } from "../library/screen"
import { overviewScreen } from "../overview/screen"
import { sessionsScreen } from "../sessions/screen"

/**
 * The activity bar's screens in the prototype's order, after Overview (which the prototype lacks,
 * spec #35); Settings is pinned apart at the bottom.
 */
export const screenOrder = ["overview", "chat", "graph", "kanban", "build", "uml", "library", "sessions"] as const

export type ScreenId = (typeof screenOrder)[number]

export interface ScreenDefinition {
  readonly id: ScreenId
  /** The screen's name, read by the activity bar's button and its tooltip. */
  readonly label: MessageKey
  /** A 20 px line icon; decorative, the label names the screen. */
  readonly icon: ComponentType
  readonly component: ComponentType
}

/** The registered screens in the prototype's order, whatever order they were registered in. */
export function orderScreens(screens: readonly ScreenDefinition[]): ScreenDefinition[] {
  return [...screens].sort((a, b) => screenOrder.indexOf(a.id) - screenOrder.indexOf(b.id))
}

/** Every screen the app ships; later tickets register theirs here. */
export const registeredScreens: readonly ScreenDefinition[] = [
  overviewScreen,
  chatScreen,
  buildScreen,
  libraryScreen,
  sessionsScreen,
]
