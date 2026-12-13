import react from "@vitejs/plugin-react"
import { defineConfig } from "electron-vite"

export default defineConfig({
  main: {
    // The workspace packages are bundled from source (the `@specwright/source` condition), so main
    // never needs a prior build of the engine; their own dependencies stay external.
    build: { externalizeDeps: { exclude: ["@specwright/engine", "@specwright/core"] } },
    resolve: { conditions: ["@specwright/source", "node", "import", "default"] },
    ssr: { resolve: { conditions: ["@specwright/source", "node", "import", "default"] } }
  },
  preload: {
    // A sandboxed preload must be CommonJS; the package is `type: module`, so name it `.cjs`.
    build: { rolldownOptions: { output: { format: "cjs", entryFileNames: "[name].cjs" } } }
  },
  renderer: {
    plugins: [react()]
  }
})
