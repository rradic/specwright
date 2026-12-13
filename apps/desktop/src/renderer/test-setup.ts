import { cleanup } from "@testing-library/react"
import { afterEach } from "vitest"
import { initialUiState, useUiStore } from "./ui/store"

afterEach(() => {
  cleanup()
  // Each window has one UI store; each test starts as a fresh window.
  useUiStore.setState(initialUiState)
})

// xterm.js measures with a canvas, which jsdom lacks; without one it falls back quietly.
HTMLCanvasElement.prototype.getContext = () => null
