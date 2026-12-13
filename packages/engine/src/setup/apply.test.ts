import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { simpleGit } from "simple-git"
import { afterEach, describe, expect, it } from "vitest"
import { loadProjectConfig } from "../config.js"
import { applyOnboarding, onboardingView, onboardingYaml, projectSandbox, projectSettingsView, saveProjectSettings } from "./apply.js"
import type { MachineAccounts, QuestionAnswers } from "./plan.js"
import type { RepoScan } from "./scan.js"

const roots: string[] = []

/** A git repo on `main` with one commit holding `files`, and a GitHub origin. */
async function repo(files: Record<string, string> = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "specwright-apply-"))
  roots.push(root)
  await write(root, { "README.md": "# App\n", ...files })
  const git = simpleGit(root)
  await git.init(["-b", "main"])
  await git.addConfig("user.name", "Ada").addConfig("user.email", "ada@example.com")
  await git.addRemote("origin", "https://github.com/acme/shop.git")
  await git.add(".").commit("Seed")
  return root
}

async function write(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
}

const read = (root: string, path: string) => readFile(join(root, path), "utf8")

const answers: Required<QuestionAnswers> = {
  source: "local",
  pr: "github",
  base: "main",
  adr: "docs/adr/",
  glossary: "GLOSSARY.md"
}

/** This machine has a Claude credential, so only the project's questions can be open. */
// This machine has both accounts, so only project.yaml's questions decide.
const connected: MachineAccounts = { claude: "oauthToken", github: "octocat" }

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe("applyOnboarding", () => {
  it("writes a project.yaml the loader reads, taking github.repo from the remote and the brief's defaults", async () => {
    const root = await repo()

    await applyOnboarding(root, answers, connected)

    expect(await loadProjectConfig(root)).toMatchObject({
      source: "local",
      pr: "github",
      base: "main",
      github: { repo: "acme/shop" },
      paths: { specs: join(root, "specs"), adr: "docs/adr/", glossary: "GLOSSARY.md" },
      build: { maxParallel: 4 },
      agents: {
        implementer: { agent: "claude-code", model: "claude-opus-5-5" },
        fixer: { agent: "claude-code", model: "claude-sonnet-5-5" }
      }
    })
    expect(await read(root, ".specwright/project.yaml")).toContain("triage:\n  ready_by: human\n")
  })

  it("keeps unknown keys and comments of an existing project.yaml", async () => {
    const root = await repo({
      ".specwright/project.yaml":
        "# Our team's config\nsource: github # where specs live\nbase: develop\npr: none\nlater_spec:\n  key: 1 # kept\n"
    })

    await applyOnboarding(root, answers, connected)

    const text = await read(root, ".specwright/project.yaml")
    expect(text).toContain("# Our team's config\n")
    expect(text).toContain("source: local # where specs live\n")
    expect(text).toContain("later_spec:\n  key: 1 # kept\n")
    expect(await loadProjectConfig(root)).toMatchObject({ source: "local", base: "main", pr: "github" })
  })

  it("adds .specwright/logs/ and .specwright/local.yaml to .gitignore once", async () => {
    const root = await repo({ ".gitignore": "node_modules" })

    await applyOnboarding(root, answers, connected)
    await applyOnboarding(root, answers, connected)

    expect(await read(root, ".gitignore")).toBe("node_modules\n.specwright/logs/\n.specwright/local.yaml\n")
  })

  it("adds only the .gitignore line that is missing", async () => {
    const root = await repo({ ".gitignore": ".specwright/logs/\n" })

    await applyOnboarding(root, answers, connected)

    expect(await read(root, ".gitignore")).toBe(".specwright/logs/\n.specwright/local.yaml\n")
  })

  it("creates a skeleton glossary when there is none", async () => {
    const root = await repo()

    await applyOnboarding(root, { ...answers, glossary: "docs/terms.md" }, connected)

    const glossary = await read(root, "docs/terms.md")
    expect(glossary).toMatch(/^# .+\n\n.+\.\n\n## Language\n$/)
  })

  it("leaves an existing glossary untouched and creates no ADR or specs folder", async () => {
    const root = await repo({ "GLOSSARY.md": "# Shop\n\nOur words.\n" })

    await applyOnboarding(root, answers, connected)

    expect(await read(root, "GLOSSARY.md")).toBe("# Shop\n\nOur words.\n")
    await expect(read(root, "docs/adr")).rejects.toThrow()
    await expect(read(root, "specs")).rejects.toThrow()
  })

  it("commits nothing: git status shows the changes", async () => {
    const root = await repo()
    const git = simpleGit(root)

    await applyOnboarding(root, answers, connected)

    expect(await git.raw(["rev-list", "--count", "HEAD"])).toBe("1\n")
    const status = await git.status()
    expect([...status.not_added].sort()).toEqual([".gitignore", ".specwright/project.yaml", "GLOSSARY.md"])
  })

  it("refuses while a question is open", async () => {
    const root = await repo()

    await expect(applyOnboarding(root, { ...answers, base: undefined }, connected)).rejects.toThrow(/base/)
  })

  it("refuses while this machine has no Claude credential, naming the question", async () => {
    const root = await repo()

    await expect(applyOnboarding(root, answers, {})).rejects.toThrow(/claude/)
    await expect(readFile(join(root, ".specwright/project.yaml"), "utf8")).rejects.toThrow()
  })

  it("takes the questions an existing config settles from it", async () => {
    const root = await repo({
      ".specwright/project.yaml": "source: unset\npr: none\nbase: dev\npaths:\n  adr: decisions/\n  glossary: TERMS.md\n"
    })
    const view = await onboardingView(root, {}, connected)

    expect(view.questions.filter((q) => q.answer === undefined).map((q) => q.id)).toEqual(["source"])
    expect(view.yaml.filter((l) => l.undecided).map((l) => l.text)).toEqual(["source: "])
    await applyOnboarding(root, { source: "local" }, connected)
    expect(await readFile(join(root, ".specwright/project.yaml"), "utf8")).toMatch(/base: dev/)
  })

  it("leaves a committed config byte for byte as it is when only this machine's questions were open", async () => {
    const committed =
      "# Our setup\nsource: github\npr: github\nbase: main\npaths:\n  adr: docs/adr/\n  glossary: GLOSSARY.md\nteam: platform\n"
    const root = await repo({ ".specwright/project.yaml": committed, ".gitignore": ".specwright/logs/\n", "GLOSSARY.md": "# Shop\n" })

    await expect(applyOnboarding(root, {}, {})).rejects.toThrow(/github, claude/)
    await applyOnboarding(root, {}, connected)

    expect(await read(root, ".specwright/project.yaml")).toBe(committed)
    expect(await simpleGit(root).status()).toMatchObject({ files: [] })
  })

  it("writes nothing at all on a committed config, not even .gitignore or a glossary", async () => {
    const committed = "source: github\npr: github\nbase: main\npaths:\n  adr: docs/adr/\n  glossary: GLOSSARY.md\n"
    const root = await repo({ ".specwright/project.yaml": committed })

    await applyOnboarding(root, {}, connected)

    expect(await simpleGit(root).status()).toMatchObject({ files: [] })
  })

  it.each(["../outside.md", "/tmp/outside.md"])("refuses a glossary path outside the repo (%s), writing nothing", async (glossary) => {
    const root = await repo()

    await expect(applyOnboarding(root, { ...answers, glossary }, connected)).rejects.toThrow(/outside the repo/)
    await expect(readFile(join(root, ".specwright/project.yaml"), "utf8")).rejects.toThrow()
  })
})

describe("projectSandbox", () => {
  it("is what project.yaml says, or what onboarding's answers would write: the runtime (Docker by default) and github.repo", async () => {
    const root = await repo()

    // Nothing answered yet: no github.repo would be written, so the image is named after the folder.
    expect(await projectSandbox(root, {})).toEqual({ sandbox: "docker" })
    expect(await projectSandbox(root, { pr: "github" })).toEqual({ sandbox: "docker", github: { repo: "acme/shop" } })

    await write(root, { ".specwright/project.yaml": "source: local\npr: none\nsandbox: podman\n" })
    expect(await projectSandbox(root, {})).toEqual({ sandbox: "podman" })
  })
})

async function settingsOf(root: string) {
  const result = await projectSettingsView(root)
  if (!result.ok) throw new Error(result.refusal)
  return result.view
}

describe("saveProjectSettings", () => {
  const handWritten = [
    "# Shop's Specwright config, kept by hand",
    "source: local # specs live in the repo",
    "pr: github",
    "base: main",
    "paths:",
    "  adr: docs/adr/",
    "  glossary: GLOSSARY.md",
    "build:",
    "  max_parallel: 4 # one per core",
    "agents:",
    "  implementer: { agent: claude-code, model: claude-opus-5-5 }",
    "deploy_notes:",
    "  owner: ops # not Specwright's",
    ""
  ].join("\n")

  it("edits a field of a hand-written config and keeps its comments and unknown key", async () => {
    const root = await repo({ ".specwright/project.yaml": handWritten })

    await saveProjectSettings(root, { maxParallel: 2 })

    const text = await read(root, ".specwright/project.yaml")
    expect(text).toContain("# Shop's Specwright config, kept by hand\n")
    expect(text).toContain("source: local # specs live in the repo\n")
    expect(text).toContain("  max_parallel: 2 # one per core\n")
    expect(text).toContain("deploy_notes:\n  owner: ops # not Specwright's\n")
    expect((await loadProjectConfig(root)).build.maxParallel).toBe(2)
  })

  it("edits the fields Skip settled: an agent's model", async () => {
    const root = await repo({ ".specwright/project.yaml": handWritten })

    await saveProjectSettings(root, { models: { implementer: "claude-sonnet-5-5" } })

    const text = await read(root, ".specwright/project.yaml")
    expect(text).toContain("  implementer: { agent: claude-code, model: claude-sonnet-5-5 }\n")
    const view = await settingsOf(root)
    expect(view.settled).toEqual({
      maxParallel: 4,
      readyBy: "human",
      models: { implementer: "claude-sonnet-5-5", reviewer: "claude-opus-5-5", fixer: "claude-sonnet-5-5" }
    })
  })

  it("leaves the change in project.yaml uncommitted", async () => {
    const root = await repo({ ".specwright/project.yaml": handWritten })
    const git = simpleGit(root)

    await saveProjectSettings(root, { base: "develop" })

    expect(await read(root, ".specwright/project.yaml")).toContain("base: develop\n")
    expect(await git.raw(["rev-list", "--count", "HEAD"])).toBe("1\n")
    expect((await git.status()).modified).toEqual([".specwright/project.yaml"])
  })

  it("shows a value the scan did not propose as the chosen option", async () => {
    const root = await repo({ ".specwright/project.yaml": handWritten.replace("base: main", "base: develop") })

    const base = (await settingsOf(root)).questions.find((q) => q.id === "base")

    expect(base?.answer).toBe("develop")
    expect(base?.options.map((o) => o.value)).toContain("develop")
  })

  it("asks no Claude question: a credential is an account, not project config", async () => {
    const root = await repo({ ".specwright/project.yaml": handWritten })

    const result = await saveProjectSettings(root, { pr: "none" })

    const view = result.ok ? result.view : undefined
    expect(view?.questions.map((q) => q.id)).toEqual(["source", "pr", "base", "adr", "glossary"])
    expect(view?.questions.find((q) => q.id === "pr")?.answer).toBe("none")
  })

  it("refuses a project that is not set up, writing nothing", async () => {
    const root = await repo()

    expect(await saveProjectSettings(root, { maxParallel: 2 })).toEqual({ ok: false, refusal: "notSetUp" })
    expect(await projectSettingsView(root)).toEqual({ ok: false, refusal: "notSetUp" })
    await expect(read(root, ".specwright/project.yaml")).rejects.toThrow()
  })

  it.each([0, 1.5])("refuses a parallel limit of %s, writing nothing", async (maxParallel) => {
    const root = await repo({ ".specwright/project.yaml": handWritten })

    expect(await saveProjectSettings(root, { maxParallel })).toEqual({ ok: false, refusal: "parallelLimit" })
    expect(await read(root, ".specwright/project.yaml")).toBe(handWritten)
  })
})

const scan: RepoScan = {
  root: "/work/app",
  git: true,
  hasCommits: true,
  identity: {},
  remotes: [{ name: "origin", url: "git@github.com:acme/shop.git" }],
  github: "acme/shop",
  stack: [],
  claudeMd: false,
  skills: [],
  config: false,
  gh: false,
  claude: false
}

describe("onboardingYaml", () => {
  it("marks undecided values and fills in the decided ones", () => {
    const lines = onboardingYaml(undefined, scan, { source: "github" })

    expect(lines.slice(0, 5)).toEqual([
      { text: "source: github", undecided: false },
      { text: "pr: ", undecided: true },
      { text: "base: ", undecided: true },
      { text: "github:", undecided: false },
      { text: "  repo: acme/shop", undecided: false }
    ])
    expect(lines).toContainEqual({ text: "  adr: ", undecided: true })
  })
})
