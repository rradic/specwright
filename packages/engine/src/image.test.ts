import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { DEFAULT_DOCKERFILE, effectiveImage } from "./index.js"

const RIVET = { github: { repo: "rradic/Rivet" } }

async function repo(dockerfile?: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "specwright-image-"))
  if (dockerfile !== undefined) {
    await mkdir(join(root, ".specwright"), { recursive: true })
    await writeFile(join(root, ".specwright", "Dockerfile"), dockerfile)
  }
  return root
}

describe("the sandbox image", () => {
  test("is specwright-<repo-slug>:<hash of the Dockerfile>, from the project's Dockerfile when it has one", async () => {
    const root = await repo("FROM scratch\n")
    // sha256("FROM scratch\n") = bb57c7da220a8753…
    expect(await effectiveImage(root, RIVET)).toEqual({
      tag: "specwright-rradic-rivet:bb57c7da220a",
      dockerfile: join(root, ".specwright", "Dockerfile"),
      context: join(root, ".specwright")
    })
  })

  test("without github.repo, the slug is the repo folder's name", async () => {
    const root = await repo("FROM scratch\n")
    const folder = root.split("/").at(-1)?.toLowerCase()
    expect((await effectiveImage(root, {})).tag).toBe(`specwright-${folder}:bb57c7da220a`)
  })

  test("the tag changes exactly when the effective Dockerfile's content changes", async () => {
    const defaults = await effectiveImage(await repo(), RIVET)
    expect(defaults.dockerfile).toBe(DEFAULT_DOCKERFILE)
    expect(defaults.tag).toMatch(/^specwright-rradic-rivet:[0-9a-f]{12}$/)

    // The default's content copied into the project: a different file, the same image.
    const copied = await effectiveImage(await repo(await readFile(DEFAULT_DOCKERFILE, "utf8")), RIVET)
    expect(copied.tag).toBe(defaults.tag)

    // One more byte: a new image.
    const edited = await effectiveImage(await repo(`${await readFile(DEFAULT_DOCKERFILE, "utf8")}\n`), RIVET)
    expect(edited.tag).not.toBe(defaults.tag)
  })

  test("the default Dockerfile has Node LTS, corepack, git and Claude Code", async () => {
    const text = await readFile(DEFAULT_DOCKERFILE, "utf8")
    expect(text).toMatch(/^FROM node:lts/m)
    expect(text).toContain("corepack enable")
    expect(text).toMatch(/apt-get install[^\n]*git/)
    expect(text).toContain("claude.ai/install.sh")
  })
})
