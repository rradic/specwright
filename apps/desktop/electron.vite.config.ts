import react from "@vitejs/plugin-react"
import { defineConfig } from "electron-vite"

export default defineConfig({
  main: {},
  preload: {
    // A sandboxed preload must be CommonJS; the package is `type: module`, so name it `.cjs`.
    build: { rolldownOptions: { output: { format: "cjs", entryFileNames: "[name].cjs" } } }
  },
  renderer: {
    plugins: [react()]
  }
})
