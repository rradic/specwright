import { configDefaults, defineConfig } from "vitest/config"

const renderer = "apps/desktop/src/renderer/**/*.test.tsx"

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, ".sandcastle/**"],
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          include: ["packages/*/src/**/*.test.{ts,tsx}", "apps/*/src/**/*.test.{ts,tsx}"],
          exclude: [...configDefaults.exclude, ".sandcastle/**", renderer]
        }
      },
      {
        // Renderer components render in jsdom with Testing Library (the first renderer tests, #36).
        extends: true,
        test: {
          name: "renderer",
          include: [renderer],
          environment: "jsdom",
          setupFiles: ["apps/desktop/src/renderer/test-setup.ts"]
        }
      }
    ]
  },
  // Workspace packages resolve to their source (the `@specwright/source` export condition), so a
  // test never needs a build of the package it imports.
  resolve: { conditions: ["@specwright/source"] },
  ssr: { resolve: { conditions: ["@specwright/source"] } }
})
