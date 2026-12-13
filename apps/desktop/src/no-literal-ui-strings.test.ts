import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

/** Every string a person reads comes from en.json (CODING_STANDARDS, Screens 7). */
const rendererDir = join(import.meta.dirname, "renderer")

function components(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return components(path)
    return entry.name.endsWith(".tsx") && !entry.name.endsWith(".test.tsx") ? [path] : []
  })
}

/** JSX text with a letter in it, or a read-aloud attribute set to a non-empty string literal (`alt=""` marks an image decorative). */
const literalText = />\s*([^<>{}]*\p{L}[^<>{}]*?)\s*</gu
const literalAttribute = /\b(aria-label|title|placeholder|alt|label)="([^"]+)"/g

/** Code the text pattern catches between two elements, where a comparison or a generic's `>` closes and the next `<` opens: it holds a bracket, `;`, `=`, a quote or a statement keyword, none of which is UI text. */
const isCode = (text: string) => /[(){};="]|\b(return|case|else|const|let)\b/.test(text)

describe("renderer strings", () => {
  it("has no literal UI text in a component", () => {
    const found = components(rendererDir).flatMap((file) => {
      // Drop arrow functions and generic parameters, whose `=>` and `<T>` the text pattern misreads.
      const source = readFileSync(file, "utf8")
        .replace(/=>/g, "  ")
        .replace(/<\w+(\s*\|\s*\w+)*>/g, (m) => " ".repeat(m.length))
      return [
        ...[...source.matchAll(literalText)].filter((m) => !isCode(m[1] ?? "")).map((m) => `${relative(rendererDir, file)}: ${m[1]}`),
        ...[...source.matchAll(literalAttribute)].map((m) => `${relative(rendererDir, file)}: ${m[0]}`)
      ]
    })
    expect(found).toEqual([])
  })
})
