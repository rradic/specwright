import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { simpleGit } from "simple-git"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { applyOnboarding } from "./apply.js"
import { createInitialCommit, initializeGit, setGitIdentity } from "./git.js"
import { gitPrerequisites, missingPrerequisites, scanRepo } from "./scan.js"

const roots: string[] = []

async function folder(files: Record<string, string> = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "specwright-git-"))
  roots.push(root)
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  return root
}

/** An empty home, so git finds no global identity and one comes only from the repo's own config (simple-git drops `GIT_CONFIG_*`). */
beforeEach(async () => {
  const home = await folder()
  vi.stubEnv("HOME", home)
  vi.stubEnv("XDG_CONFIG_HOME", home)
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe("the scan's prerequisites", () => {
  it("gitPrerequisites reports them for a folder in one call", async () => {
    expect(await gitPrerequisites(await folder(), { path: "" })).toEqual(["git"])
  })

  it("reports a folder that is not a git repository", async () => {
    expect(missingPrerequisites(await scanRepo(await folder(), { path: "" }))).toEqual(["git"])
  })

  it("reports a repository with no commits and no identity", async () => {
    const root = await folder()
    await simpleGit(root).init()

    const scan = await scanRepo(root, { path: "" })
    expect(scan.identity).toEqual({})
    expect(missingPrerequisites(scan)).toEqual(["identity", "commits"])
  })

  it("reports an identity with only a name as missing", async () => {
    const root = await folder()
    await simpleGit(root).init()
    await simpleGit(root).addConfig("user.name", "Ada")

    expect(missingPrerequisites(await scanRepo(root, { path: "" }))).toEqual(["identity", "commits"])
  })

  it("reports nothing for a repository with an identity and a commit", async () => {
    const root = await folder({ "README.md": "# App\n" })
    const git = simpleGit(root)
    await git.init()
    await git.addConfig("user.name", "Ada").addConfig("user.email", "ada@example.com")
    await git.add(".").commit("Seed")

    expect(missingPrerequisites(await scanRepo(root, { path: "" }))).toEqual([])
  })
})

describe("initializeGit", () => {
  it("creates a repository on the chosen base branch", async () => {
    const root = await folder({ "README.md": "# App\n" })

    await initializeGit(root, "trunk")

    expect(await scanRepo(root, { path: "" })).toMatchObject({ git: true, hasCommits: false, currentBranch: "trunk" })
  })

  it("refuses a folder already in a repository, and a base that is no branch name", async () => {
    const root = await folder()
    await expect(initializeGit(root, "two words")).rejects.toThrow(/two words/)
    expect((await scanRepo(root, { path: "" })).git).toBe(false)

    await initializeGit(root, "main")
    await expect(initializeGit(root, "trunk")).rejects.toThrow(/already/)
    expect((await scanRepo(root, { path: "" })).currentBranch).toBe("main")
  })
})

describe("setGitIdentity", () => {
  it("writes user.name and user.email to the repository's own config", async () => {
    const root = await folder()
    await initializeGit(root, "main")

    await setGitIdentity(root, { name: " Ada Lovelace ", email: "ada@example.com" })

    expect((await scanRepo(root, { path: "" })).identity).toEqual({ name: "Ada Lovelace", email: "ada@example.com" })
    const local = await simpleGit(root).raw(["config", "--local", "--get", "user.email"])
    expect(local.trim()).toBe("ada@example.com")
  })

  it("refuses a blank name or email, writing nothing", async () => {
    const root = await folder()
    await initializeGit(root, "main")

    await expect(setGitIdentity(root, { name: "Ada", email: " " })).rejects.toThrow()
    expect((await scanRepo(root, { path: "" })).identity).toEqual({})
  })
})

describe("createInitialCommit", () => {
  it("commits the onboarding files on the base branch", async () => {
    const root = await folder({ "src/index.ts": "export {}\n" })
    await initializeGit(root, "trunk")
    await setGitIdentity(root, { name: "Ada", email: "ada@example.com" })
    await applyOnboarding(
      root,
      { source: "local", pr: "none", base: "trunk", adr: "docs/adr/", glossary: "GLOSSARY.md" },
      { claude: "oauthToken" },
      { path: "" }
    )

    await createInitialCommit(root)

    const git = simpleGit(root)
    const files = (await git.raw(["ls-tree", "-r", "--name-only", "trunk"])).trim().split("\n")
    expect(files).toEqual(expect.arrayContaining([".specwright/project.yaml", ".gitignore", "GLOSSARY.md", "src/index.ts"]))
    expect(missingPrerequisites(await scanRepo(root, { path: "" }))).toEqual([])
    expect((await git.status()).isClean()).toBe(true)
  })

  it("refuses a repository that already has commits", async () => {
    const root = await folder({ "README.md": "# App\n" })
    await initializeGit(root, "main")
    await setGitIdentity(root, { name: "Ada", email: "ada@example.com" })
    await createInitialCommit(root)

    await expect(createInitialCommit(root)).rejects.toThrow(/already/)
  })
})
