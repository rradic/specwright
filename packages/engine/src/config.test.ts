import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { ConfigError, loadProjectConfig } from "./config.js"

let root: string
const file = () => join(root, ".specwright", "project.yaml")

async function writeConfig(text: string) {
  await mkdir(join(root, ".specwright"), { recursive: true })
  await writeFile(file(), text)
}

async function failure(promise: Promise<unknown>): Promise<ConfigError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(ConfigError)
  return error as ConfigError
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "specwright-config-"))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe("loadProjectConfig", () => {
  it("reads source, base and paths.specs, resolving the specs path against the root", async () => {
    await writeConfig("source: local\nbase: main\npaths:\n  specs: work/specs/\n")
    expect(await loadProjectConfig(root)).toEqual({
      source: "local",
      base: "main",
      paths: { specs: join(root, "work", "specs") }
    })
  })

  it("defaults paths.specs to specs/ under the root", async () => {
    await writeConfig("source: github\nbase: develop\n")
    expect(await loadProjectConfig(root)).toEqual({
      source: "github",
      base: "develop",
      paths: { specs: join(root, "specs") }
    })
  })

  it("ignores keys it does not know, at the top and under paths", async () => {
    await writeConfig(
      [
        "source: local # local | github",
        "pr: none",
        "base: main",
        "paths:",
        "  specs: specs/",
        "  adr: docs/adr/",
        "build:",
        "  max_parallel: 4",
        "agents:",
        "  implementer: { agent: claude-code, model: claude-opus-5-5 }",
        ""
      ].join("\n")
    )
    expect(await loadProjectConfig(root)).toEqual({
      source: "local",
      base: "main",
      paths: { specs: join(root, "specs") }
    })
  })

  it("fails with a tagged error naming the file when it is missing", async () => {
    const error = await failure(loadProjectConfig(root))
    expect(error._tag).toBe("ConfigError")
    expect(error.reason).toBe("missing")
    expect(error.file).toBe(file())
    expect(error.message).toContain(file())
  })

  it("reports a config that exists but cannot be read as unreadable, not missing", async () => {
    await mkdir(file(), { recursive: true })
    const error = await failure(loadProjectConfig(root))
    expect(error.reason).toBe("unreadable")
    expect(error.file).toBe(file())
  })

  it("fails with a tagged error naming the file when the YAML is invalid", async () => {
    await writeConfig("source: local\nbase: [main\n")
    const error = await failure(loadProjectConfig(root))
    expect(error.reason).toBe("yaml")
    expect(error.file).toBe(file())
  })

  it("fails naming the file and the field when source is not local or github", async () => {
    await writeConfig("source: gitlab\nbase: main\n")
    const error = await failure(loadProjectConfig(root))
    expect(error.reason).toBe("invalid")
    expect(error.file).toBe(file())
    expect(error.field).toBe("source")
    expect(error.message).toContain("source")
    expect(error.message).toContain(file())
  })

  it("names a nested field by its dotted path", async () => {
    await writeConfig("source: local\nbase: main\npaths:\n  specs: 42\n")
    const error = await failure(loadProjectConfig(root))
    expect(error.field).toBe("paths.specs")
  })

  it("names the missing field when base is absent", async () => {
    await writeConfig("source: local\n")
    const error = await failure(loadProjectConfig(root))
    expect(error.field).toBe("base")
  })
})
