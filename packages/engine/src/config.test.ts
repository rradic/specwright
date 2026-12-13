import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { ConfigError, loadProjectConfig, readInclusionSettings, writeInclusionSetting } from "./config.js"

let root: string
const file = () => join(root, ".specwright", "project.yaml")

async function writeConfig(text: string) {
  await mkdir(join(root, ".specwright"), { recursive: true })
  await writeFile(file(), text)
}

async function writePackage(scripts: Record<string, string>, lockfile?: string) {
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "app", scripts }))
  if (lockfile !== undefined) await writeFile(join(root, lockfile), "")
}

const REPO = "github:\n  repo: acme/app\n"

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
    await writeConfig(`source: local\nbase: main\npaths:\n  specs: work/specs/\n${REPO}`)
    expect(await loadProjectConfig(root)).toMatchObject({
      source: "local",
      base: "main",
      paths: { specs: join(root, "work", "specs") }
    })
  })

  it("defaults paths.specs to specs/ under the root", async () => {
    await writeConfig(`source: github\nbase: develop\n${REPO}`)
    expect(await loadProjectConfig(root)).toMatchObject({
      source: "github",
      base: "develop",
      paths: { specs: join(root, "specs") }
    })
  })

  it("reads paths.adr and paths.glossary as written, relative to the root, defaulting to docs/adr/ and GLOSSARY.md", async () => {
    await writeConfig(`source: local\nbase: main\npaths:\n  adr: architecture/decisions/\n  glossary: docs/terms.md\n${REPO}`)
    expect((await loadProjectConfig(root)).paths).toEqual({
      specs: join(root, "specs"),
      adr: "architecture/decisions/",
      glossary: "docs/terms.md",
      knowledge: ["docs/"]
    })
    await writeConfig(`source: local\nbase: main\n${REPO}`)
    expect((await loadProjectConfig(root)).paths).toMatchObject({ adr: "docs/adr/", glossary: "GLOSSARY.md" })
  })

  it("reads paths.knowledge as a list of folders relative to the root, defaulting to docs/", async () => {
    await writeConfig(`source: local\nbase: main\npaths:\n  knowledge: [docs/domain/, notes/]\n${REPO}`)
    expect((await loadProjectConfig(root)).paths.knowledge).toEqual(["docs/domain/", "notes/"])
    await writeConfig(`source: local\nbase: main\n${REPO}`)
    expect((await loadProjectConfig(root)).paths.knowledge).toEqual(["docs/"])
  })

  it("refuses a paths.knowledge that is not a list of folders", async () => {
    await writeConfig(`source: local\nbase: main\npaths:\n  knowledge: 42\n${REPO}`)
    expect((await failure(loadProjectConfig(root))).field).toBe("paths.knowledge")
  })

  it("ignores keys it does not know, at the top and under paths", async () => {
    await writeConfig(
      [
        "source: local # local | github",
        "pr: none",
        "base: main",
        "paths:",
        "  specs: specs/",
        "  plans: plans/",
        "build:",
        "  max_parallel: 4",
        "  lane: spec-{n}-{slug}",
        "agents:",
        "  implementer: { agent: claude-code, model: claude-opus-5-5, effort: high }",
        "  writer: { agent: claude-code, model: claude-opus-5-5 }",
        "touches:",
        "  ignore: []",
        ""
      ].join("\n")
    )
    const config = await loadProjectConfig(root)
    expect(config).toMatchObject({
      source: "local",
      base: "main",
      paths: { specs: join(root, "specs"), adr: "docs/adr/", glossary: "GLOSSARY.md", knowledge: ["docs/"] },
      pr: "none",
      build: { maxParallel: 4 }
    })
    expect(config).not.toHaveProperty("touches")
    expect(config.agents).not.toHaveProperty("writer")
    expect(config.agents.implementer).toEqual({ agent: "claude-code", model: "claude-opus-5-5" })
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

describe("loadProjectConfig: what a build needs", () => {
  it("takes the brief's defaults for every build key it is not given", async () => {
    await writeConfig(`source: github\nbase: main\n${REPO}`)
    const config = await loadProjectConfig(root)
    expect(config.pr).toBe("github")
    expect(config.github).toEqual({ repo: "acme/app" })
    expect(config.sandbox).toBe("docker")
    expect(config.build).toEqual({
      install: [],
      gates: "no gates configured",
      sync: "merge",
      maxParallel: 4,
      maxRounds: 12
    })
    expect(config.agents).toEqual({
      implementer: { agent: "claude-code", model: "claude-opus-5-5" },
      reviewer: { agent: "claude-code", model: "claude-opus-5-5" },
      fixer: { agent: "claude-code", model: "claude-sonnet-5-5" }
    })
  })

  it("reads every build key it is given, an agent role filling its missing half from the default", async () => {
    await writeConfig(
      [
        "source: local",
        "base: main",
        "pr: none",
        "sandbox: podman",
        "build:",
        "  install: make deps",
        "  gates:",
        "    merge: [make lint]",
        "    lane_end: [make lint, make test]",
        "  sync: rebase",
        "  max_parallel: 2",
        "  max_rounds: 3",
        "agents:",
        "  reviewer: { model: claude-fable-5-2 }",
        "  fixer: { agent: codex, model: gpt-x }",
        ""
      ].join("\n")
    )
    await writePackage({ check: "tsc", test: "vitest" }, "pnpm-lock.yaml")
    const config = await loadProjectConfig(root)
    expect(config.pr).toBe("none")
    expect(config.github).toBeUndefined()
    expect(config.sandbox).toBe("podman")
    expect(config.build).toEqual({
      install: ["make deps"],
      gates: { merge: ["make lint"], laneEnd: ["make lint", "make test"] },
      sync: "rebase",
      maxParallel: 2,
      maxRounds: 3
    })
    expect(config.agents).toEqual({
      implementer: { agent: "claude-code", model: "claude-opus-5-5" },
      reviewer: { agent: "claude-code", model: "claude-fable-5-2" },
      fixer: { agent: "codex", model: "gpt-x" }
    })
  })

  it("reads build.install as a list of commands", async () => {
    await writeConfig(`source: local\nbase: main\npr: none\nbuild:\n  install: [corepack enable, pnpm i]\n`)
    expect((await loadProjectConfig(root)).build.install).toEqual(["corepack enable", "pnpm i"])
  })

  it("derives pnpm gates from the check, build and test scripts when build.gates is absent", async () => {
    await writeConfig(`source: local\nbase: main\n${REPO}`)
    await writePackage({ check: "biome check", build: "tsc", test: "vitest", lint: "eslint" }, "pnpm-lock.yaml")
    const { build } = await loadProjectConfig(root)
    expect(build.gates).toEqual({
      merge: ["pnpm run check", "pnpm run build"],
      laneEnd: ["pnpm run check", "pnpm run build", "pnpm run test"]
    })
  })

  it("derives npm gates from only the scripts that exist", async () => {
    await writeConfig(`source: local\nbase: main\n${REPO}`)
    await writePackage({ build: "tsc", test: "jest" }, "package-lock.json")
    const { build } = await loadProjectConfig(root)
    expect(build.gates).toEqual({ merge: ["npm run build"], laneEnd: ["npm run build", "npm run test"] })
  })

  it("derives yarn gates, a repo with only a test script getting a lane-end gate and an empty merge gate", async () => {
    await writeConfig(`source: local\nbase: main\n${REPO}`)
    await writePackage({ test: "jest" }, "yarn.lock")
    const { build } = await loadProjectConfig(root)
    expect(build.gates).toEqual({ merge: [], laneEnd: ["yarn run test"] })
  })

  it("says no gates configured for a package.json with none of the scripts", async () => {
    await writeConfig(`source: local\nbase: main\n${REPO}`)
    await writePackage({ lint: "eslint", start: "node ." }, "pnpm-lock.yaml")
    expect((await loadProjectConfig(root)).build.gates).toBe("no gates configured")
  })

  it("keeps a configured build.gates over the scripts in package.json", async () => {
    await writeConfig(`source: local\nbase: main\n${REPO}build:\n  gates:\n    merge: [cargo check]\n`)
    await writePackage({ check: "tsc", test: "vitest" }, "pnpm-lock.yaml")
    expect((await loadProjectConfig(root)).build.gates).toEqual({ merge: ["cargo check"], laneEnd: [] })
  })

  it("says no gates configured for a build.gates with both lists empty", async () => {
    await writeConfig(`source: local\nbase: main\n${REPO}build:\n  gates:\n    merge: []\n    lane_end: []\n`)
    await writePackage({ check: "tsc" }, "pnpm-lock.yaml")
    expect((await loadProjectConfig(root)).build.gates).toBe("no gates configured")
  })

  it("fails naming github.repo when pr is github, explicitly or by default, and no repo is given", async () => {
    for (const text of ["source: local\nbase: main\npr: github\n", "source: local\nbase: main\n"]) {
      await writeConfig(text)
      const error = await failure(loadProjectConfig(root))
      expect(error.reason).toBe("invalid")
      expect(error.field).toBe("github.repo")
      expect(error.message).toContain("github.repo")
    }
  })

  it("fails naming the field when an enum has a wrong value", async () => {
    const cases = [
      ["pr: gitlab\n", "pr"],
      ["sandbox: lxc\n", "sandbox"],
      ["build:\n  sync: squash\n", "build.sync"],
      ["build:\n  max_parallel: 0\n", "build.max_parallel"]
    ] as const
    for (const [yaml, field] of cases) {
      await writeConfig(`source: local\nbase: main\n${REPO}${yaml}`)
      const error = await failure(loadProjectConfig(root))
      expect(error.field).toBe(field)
    }
  })

  it("fails naming package.json when it must derive gates from one that is not JSON", async () => {
    await writeConfig(`source: local\nbase: main\n${REPO}`)
    await writeFile(join(root, "package.json"), "{ not json")
    const error = await failure(loadProjectConfig(root))
    expect(error.file).toBe(join(root, "package.json"))
  })
})

describe("inclusion settings", () => {
  const local = () => join(root, ".specwright", "local.yaml")
  const ALL = ["chat", "implementer", "reviewer", "fixer"] as const

  it("reads none when project.yaml has no knowledge: key and there is no local.yaml", async () => {
    await writeConfig(`source: local\nbase: main\n${REPO}`)

    expect(await readInclusionSettings(root)).toEqual({ project: {}, global: {} })
  })

  it("reads the project's items from knowledge: and global items from local.yaml, filling what a setting leaves out with the defaults", async () => {
    await writeConfig(
      `source: local\nbase: main\n${REPO}knowledge:\n  docs/adr/0014-use-sqlite.md: { include: always, roles: [implementer, reviewer] }\n  docs/brief.md: { roles: [chat] }\n  docs/odd.md: { include: sometimes, roles: [chat, writer] }\n`
    )
    await writeFile(local(), "knowledge:\n  knowledge/billing.md:\n    include: never\n")

    expect(await readInclusionSettings(root)).toEqual({
      project: {
        "docs/adr/0014-use-sqlite.md": { include: "always", roles: ["implementer", "reviewer"] },
        "docs/brief.md": { include: "mentioned", roles: ["chat"] },
        "docs/odd.md": { include: "mentioned", roles: ["chat"] }
      },
      global: { "knowledge/billing.md": { include: "never", roles: ALL } }
    })
  })

  it("writes a project item into knowledge:, keeping the file's other keys and comments", async () => {
    await writeConfig(`# The team's config\nsource: local # tracker\nbase: main\n${REPO}future: { kept: true }\n`)

    await writeInclusionSetting(root, "project", "docs/adr/0014-use-sqlite.md", { include: "always", roles: ["implementer"] })
    await writeInclusionSetting(root, "project", "docs/brief.md", { include: "never", roles: ALL })
    await writeInclusionSetting(root, "project", "docs/adr/0014-use-sqlite.md", { include: "mentioned", roles: ["reviewer"] })

    const text = await readFile(file(), "utf8")
    expect(text).toContain("# The team's config")
    expect(text).toContain("source: local # tracker")
    expect(text).toContain("future: { kept: true }")
    expect((await readInclusionSettings(root)).project).toEqual({
      "docs/adr/0014-use-sqlite.md": { include: "mentioned", roles: ["reviewer"] },
      "docs/brief.md": { include: "never", roles: ALL }
    })
    expect((await loadProjectConfig(root)).base).toBe("main")
  })

  it("writes a global item into local.yaml, creating it, and keeps its other keys and comments on the next write", async () => {
    await writeConfig(`source: local\nbase: main\n${REPO}`)

    await writeInclusionSetting(root, "global", "knowledge/billing.md", { include: "always", roles: ["chat"] })
    await writeFile(local(), `# mine\n${await readFile(local(), "utf8")}skills: { tdd: on }\n`)
    await writeInclusionSetting(root, "global", "agent-rules/solid.md", { include: "never", roles: ALL })

    const text = await readFile(local(), "utf8")
    expect(text).toContain("# mine")
    expect(text).toContain("skills: { tdd: on }")
    expect((await readInclusionSettings(root)).global).toEqual({
      "knowledge/billing.md": { include: "always", roles: ["chat"] },
      "agent-rules/solid.md": { include: "never", roles: ALL }
    })
    expect(await readFile(file(), "utf8")).not.toContain("billing")
  })
})
