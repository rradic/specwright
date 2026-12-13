import { cleanup } from "@testing-library/react"
import { afterEach } from "vitest"
import { useUiStore } from "./ui/store"

afterEach(() => {
  cleanup()
  // Each window has one UI store; each test starts as a fresh window.
  useUiStore.setState({ activeScreen: undefined })
})

// xterm.js measures with a canvas, which jsdom lacks; without one it falls back quietly.
HTMLCanvasElement.prototype.getContext = () => null
