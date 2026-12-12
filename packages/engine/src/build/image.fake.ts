/** The fake image store for headless engine tests: a set of built tags; building adds one. */
import type { Images } from "./image.js"

export interface FakeImages extends Images {
  readonly built: Set<string>
}

export function fakeImages(built: Iterable<string> = []): FakeImages {
  const tags = new Set(built)
  return {
    built: tags,
    exists: async (tag) => tags.has(tag),
    async build(image, onOutput) {
      onOutput(`building ${image.tag}\n`)
      tags.add(image.tag)
    }
  }
}
