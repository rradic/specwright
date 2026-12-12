import { configDefaults, defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.{ts,tsx}", "apps/*/src/**/*.test.{ts,tsx}"],
    exclude: [...configDefaults.exclude, ".sandcastle/**"]
  },
  // Workspace packages resolve to their source (the `@specwright/source` export condition), so a
  // test never needs a build of the package it imports.
  resolve: { conditions: ["@specwright/source"] },
  ssr: { resolve: { conditions: ["@specwright/source"] } }
})
