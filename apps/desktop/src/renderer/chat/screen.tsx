import type { ScreenDefinition } from "../screens/registry"
import { Chat } from "./Chat"

/** A 20 px speech bubble: talking to the agent. */
function ChatIcon() {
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
      <path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />
    </svg>
  )
}

export const chatScreen: ScreenDefinition = { id: "chat", label: "screen.chat", icon: ChatIcon, component: Chat }
