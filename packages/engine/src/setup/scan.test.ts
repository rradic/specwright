import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { simpleGit } from "simple-git"
import { afterEach, describe, expect, it } from "vitest"
import { scanRepo } from "./scan.js"

const roots: string[] = []

async function folder(files: Record<string, string> = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "specwright-scan-"))
  roots.push(root)
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  return root
}

/** A git repo on `main` with one commit holding `files`. */
async function repo(files: Record<string, string> = {}): Promise<string> {
  const root = await folder({ "README.md": "# App\n", ...files })
  const git = simpleGit(root)
  await git.init(["-b", "main"])
  await git.addConfig("user.name", "Ada").addConfig("user.email", "ada@example.com")
  await git.add(".").commit("Seed")
  return root
}

/** A PATH holding one folder with an executable per name. */
async function pathWith(...names: string[]): Promise<string> {
  const bin = await folder()
  for (const name of names) {
    await writeFile(join(bin, name), "#!/bin/sh\n")
    await chmod(join(bin, name), 0o755)
  }
  return bin
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe("scanRepo", () => {
  it("sees a folder that is not a git repository, and nothing else in it", async () => {
    const root = await folder()

    expect(await scanRepo(root, { path: "" })).toEqual({
      root,
      git: false,
      hasCommits: false,
      identity: {},
      remotes: [],
      stack: [],
      claudeMd: false,
      skills: [],
      config: false,
      gh: false,
      claude: false
    })
  })

  it("reads a GitHub origin as owner/name, origin/HEAD as the base, and the git identity", async () => {
    const root = await repo()
    const git = simpleGit(root)
    await git.addRemote("origin", "git@github.com:acme/shop.git")
    await git.raw(["update-ref", "refs/remotes/origin/develop", "HEAD"])
    await git.raw(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/develop"])

    expect(await scanRepo(root, { path: "" })).toMatchObject({
      git: true,
      hasCommits: true,
      identity: { name: "Ada", email: "ada@example.com" },
      remotes: [{ name: "origin", url: "git@github.com:acme/shop.git" }],
      github: "acme/shop",
      originHead: "develop",
      currentBranch: "main"
    })
  })

  it("reads an https GitHub remote", async () => {
    const root = await repo()
    await simpleGit(root).addRemote("origin", "https://github.com/acme/shop.git")

    expect((await scanRepo(root, { path: "" })).github).toBe("acme/shop")
  })

  it("lists a non-GitHub remote without a GitHub repo", async () => {
    const root = await repo()
    await simpleGit(root).addRemote("origin", "git@gitlab.com:acme/shop.git")

    const scan = await scanRepo(root, { path: "" })
    expect(scan.remotes).toEqual([{ name: "origin", url: "git@gitlab.com:acme/shop.git" }])
    expect(scan.github).toBeUndefined()
  })

  it("falls back to the current branch without a remote", async () => {
    const root = await repo()

    const scan = await scanRepo(root, { path: "" })
    expect(scan.remotes).toEqual([])
    expect(scan.originHead).toBeUndefined()
    expect(scan.currentBranch).toBe("main")
  })

  it("sees a repository with no commits yet, on its unborn branch", async () => {
    const root = await folder()
    await simpleGit(root).init(["-b", "trunk"])

    expect(await scanRepo(root, { path: "" })).toMatchObject({ git: true, hasCommits: false, currentBranch: "trunk" })
  })

  it("finds CLAUDE.md, skills, an ADR folder, a glossary, an existing config and the stack", async () => {
    const root = await repo({
      "CLAUDE.md": "# Rules\n",
      ".claude/skills/grill/SKILL.md": "grill",
      ".claude/skills/tdd/SKILL.md": "tdd",
      "docs/adr/0001-first.md": "# 1\n",
      "docs/GLOSSARY.md": "# Terms\n",
      ".specwright/project.yaml": "source: local\nbase: main\npr: none\n",
      "package.json": "{}",
      "pnpm-lock.yaml": "",
      "tsconfig.json": "{}"
    })

    expect(await scanRepo(root, { path: "" })).toMatchObject({
      claudeMd: true,
      skills: ["grill", "tdd"],
      adr: "docs/adr/",
      glossary: "docs/GLOSSARY.md",
      config: true,
      stack: ["Node.js", "pnpm", "TypeScript"]
    })
  })

  it("has no ADR folder or glossary when the repo has none", async () => {
    const root = await repo({ "docs/notes.md": "notes" })

    const scan = await scanRepo(root, { path: "" })
    expect(scan.adr).toBeUndefined()
    expect(scan.glossary).toBeUndefined()
  })

  it("finds gh and claude on the PATH", async () => {
    const root = await folder()

    expect(await scanRepo(root, { path: await pathWith("gh") })).toMatchObject({ gh: true, claude: false })
    expect(await scanRepo(root, { path: await pathWith("gh", "claude") })).toMatchObject({ gh: true, claude: true })
  })
})
