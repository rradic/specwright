import { describe, expect, it } from "vitest"
import { type MachineAccounts, onboardingPlan } from "./plan.js"
import type { SandboxStatus } from "./sandbox.js"
import type { RepoScan } from "./scan.js"

const bare: RepoScan = {
  root: "/work/app",
  git: true,
  hasCommits: true,
  identity: { name: "Ada", email: "ada@example.com" },
  remotes: [],
  stack: [],
  claudeMd: false,
  skills: [],
  config: false,
  gh: false,
  claude: false
}
const onGitHub: RepoScan = {
  ...bare,
  remotes: [{ name: "origin", url: "git@github.com:acme/shop.git" }],
  github: "acme/shop",
  originHead: "develop",
  currentBranch: "feature/x"
}

const question = (scan: RepoScan, id: string, answers = {}) => onboardingPlan(scan, {}, answers, {}).find((q) => q.id === id)

describe("onboardingPlan", () => {
  it("asks Source, PR, base, Claude for builds, the ADR folder and the glossary, in that order", () => {
    expect(onboardingPlan(bare, {}, {}, {}).map((q) => q.id)).toEqual(["source", "pr", "base", "claude", "adr", "glossary"])
  })

  it("leaves Claude for builds open until this machine has a Claude credential, and answers it with its kind", () => {
    expect(question(bare, "claude")).toEqual({
      id: "claude",
      options: [{ value: "oauthToken" }, { value: "apiKey" }],
      recommended: "oauthToken",
      reason: { kind: "subscription" }
    })
    expect(onboardingPlan(bare, {}, {}, { claude: "apiKey" }).find((q) => q.id === "claude")?.answer).toBe("apiKey")
  })

  it("asks for a GitHub account after base when the source or PR is GitHub, answered by this machine's account", () => {
    const ids = (config: object, accounts = {}) =>
      onboardingPlan(onGitHub, config, {}, accounts)
        .filter((q) => q.answer === undefined)
        .map((q) => q.id)
    expect(ids({ source: "local", pr: "none" })).not.toContain("github")
    expect(ids({ source: "local", pr: "github", base: "develop" })).toEqual(["github", "claude", "adr", "glossary"])
    expect(onboardingPlan(onGitHub, {}, { source: "github" }, {}).map((q) => q.id)).toEqual([
      "source",
      "pr",
      "base",
      "github",
      "claude",
      "adr",
      "glossary"
    ])
    expect(ids({ source: "github" }, { github: "octocat" })).not.toContain("github")
  })

  it("offers the device flow, and the existing gh login, recommended, only when gh is installed", () => {
    const github = (scan: RepoScan) => onboardingPlan(scan, {}, { source: "github" }, {}).find((q) => q.id === "github")
    expect(github(onGitHub)).toEqual({
      id: "github",
      options: [{ value: "deviceFlow" }],
      recommended: "deviceFlow",
      reason: { kind: "deviceFlow" }
    })
    expect(github({ ...onGitHub, gh: true })).toMatchObject({
      options: [{ value: "deviceFlow" }, { value: "gh" }],
      recommended: "gh",
      reason: { kind: "ghInstalled" }
    })
  })

  it("on a configured repo, asks a fresh machine only for its Claude credential", () => {
    const config = { source: "local", pr: "none", base: "main", adr: "docs/adr/", glossary: "GLOSSARY.md" } as const
    const open = onboardingPlan(bare, config, {}, {}).filter((q) => q.answer === undefined)
    expect(open.map((q) => q.id)).toEqual(["claude"])
  })

  it("on a colleague's GitHub config, opens exactly what a fresh machine lacks, and nothing once it has everything", () => {
    const config = { source: "github", pr: "github", base: "develop", adr: "docs/adr/", glossary: "GLOSSARY.md" } as const
    const open = (accounts: MachineAccounts) =>
      onboardingPlan(onGitHub, config, {}, accounts)
        .filter((q) => q.answer === undefined)
        .map((q) => q.id)
    const tag = "specwright-shop:bb57c7da220a"

    expect(open({ sandbox: { runtime: "docker", state: "running", image: { tag, state: "missing" } } })).toEqual([
      "github",
      "claude",
      "sandbox"
    ])
    expect(
      open({ github: "octocat", claude: "oauthToken", sandbox: { runtime: "docker", state: "running", image: { tag, state: "built" } } })
    ).toEqual([])
  })

  it("recommends the GitHub source and GitHub PRs from a GitHub remote", () => {
    expect(question(onGitHub, "source")).toMatchObject({
      options: [{ value: "local" }, { value: "github" }],
      recommended: "github",
      reason: { kind: "githubRemote", repo: "acme/shop" }
    })
    expect(question(onGitHub, "pr")).toMatchObject({
      options: [{ value: "github" }, { value: "none" }],
      recommended: "github",
      reason: { kind: "githubRemote", repo: "acme/shop" }
    })
  })

  it("recommends the local source and no PRs without a GitHub remote, with GitHub disabled for the PR only", () => {
    expect(question(bare, "source")).toMatchObject({
      options: [{ value: "local" }, { value: "github" }],
      recommended: "local",
      reason: { kind: "noGithubRemote" }
    })
    expect(question(bare, "pr")).toMatchObject({
      options: [{ value: "github", disabled: { kind: "noGithubRemote" } }, { value: "none" }],
      recommended: "none",
      reason: { kind: "noGithubRemote" }
    })
  })

  it("with the local source on a GitHub remote, still recommends PRs on the remote's repo", () => {
    expect(question(onGitHub, "pr", { source: "local" })).toMatchObject({
      recommended: "github",
      reason: { kind: "githubRemote", repo: "acme/shop" }
    })
  })

  it("proposes the base from origin/HEAD, else the current branch, else main", () => {
    expect(question(onGitHub, "base")).toMatchObject({
      options: [{ value: "develop" }, { value: "feature/x" }],
      recommended: "develop",
      reason: { kind: "originHead", branch: "develop" }
    })
    expect(question({ ...bare, currentBranch: "trunk" }, "base")).toMatchObject({
      options: [{ value: "trunk" }],
      recommended: "trunk",
      reason: { kind: "currentBranch", branch: "trunk" }
    })
    expect(question({ ...bare, git: false }, "base")).toMatchObject({
      options: [{ value: "main" }],
      recommended: "main",
      reason: { kind: "noBranch" }
    })
  })

  it("recommends the ADR folder and glossary the repo has", () => {
    const scan = { ...bare, adr: "doc/adr/", glossary: "docs/GLOSSARY.md" }
    expect(question(scan, "adr")).toMatchObject({
      options: [{ value: "doc/adr/" }],
      recommended: "doc/adr/",
      reason: { kind: "found", path: "doc/adr/" }
    })
    expect(question(scan, "glossary")).toMatchObject({
      options: [{ value: "docs/GLOSSARY.md" }],
      recommended: "docs/GLOSSARY.md",
      reason: { kind: "found", path: "docs/GLOSSARY.md" }
    })
  })

  it("proposes docs/adr/ and a new GLOSSARY.md when the repo has neither", () => {
    expect(question(bare, "adr")).toMatchObject({ recommended: "docs/adr/", reason: { kind: "createdLater" } })
    expect(question(bare, "glossary")).toMatchObject({ recommended: "GLOSSARY.md", reason: { kind: "skeleton" } })
  })

  it("marks the questions answered so far, with their answer", () => {
    const plan = onboardingPlan(onGitHub, {}, { source: "local", base: "feature/x" }, {})
    expect(plan.map((q) => q.answer)).toEqual(["local", undefined, "feature/x", undefined, undefined, undefined])
  })

  it("counts a question the existing config settles as answered, this session's answer winning", () => {
    const plan = onboardingPlan(onGitHub, { pr: "none", base: "dev", adr: "decisions/" }, { base: "main" }, { claude: "oauthToken" })
    expect(plan.map((q) => [q.id, q.answer])).toEqual([
      ["source", undefined],
      ["pr", "none"],
      ["base", "main"],
      ["claude", "oauthToken"],
      ["adr", "decisions/"],
      ["glossary", undefined]
    ])
  })

  it("leaves a PR answer of github open when the repo has no GitHub remote", () => {
    expect(question(bare, "pr", { pr: "github" })?.answer).toBeUndefined()
  })

  it("asks for the sandbox after Claude for builds when this machine's sandbox status is known, open until its image is built", () => {
    const sandbox = (status: SandboxStatus) => onboardingPlan(bare, {}, {}, { sandbox: status }).find((q) => q.id === "sandbox")
    const ids = onboardingPlan(bare, {}, {}, { sandbox: { runtime: "docker", state: "notInstalled" } }).map((q) => q.id)
    expect(ids).toEqual(["source", "pr", "base", "claude", "sandbox", "adr", "glossary"])

    const stopped: SandboxStatus = { runtime: "podman", state: "notRunning" }
    expect(sandbox(stopped)).toEqual({
      id: "sandbox",
      options: [{ value: "podman" }],
      recommended: "podman",
      reason: { kind: "sandbox", status: stopped }
    })
    const tag = "specwright-app:bb57c7da220a"
    expect(sandbox({ runtime: "docker", state: "notInstalled" })?.answer).toBeUndefined()
    expect(sandbox({ runtime: "docker", state: "running", image: { tag, state: "missing" } })?.answer).toBeUndefined()
    expect(sandbox({ runtime: "docker", state: "running", image: { tag, state: "stale" } })?.answer).toBeUndefined()
    expect(sandbox({ runtime: "docker", state: "running", image: { tag, state: "built" } })?.answer).toBe("docker")
  })

  it("asks first to initialize git in a folder that is no repository, recommending it, and nothing about the identity yet", () => {
    const noGit: RepoScan = { ...bare, git: false, hasCommits: false, identity: {} }
    const plan = onboardingPlan(noGit, {}, {}, {})
    expect(plan.map((q) => q.id)).toEqual(["git", "source", "pr", "base", "claude", "adr", "glossary"])
    expect(plan[0]).toEqual({ id: "git", options: [{ value: "init" }], recommended: "init", reason: { kind: "noGit" } })
  })

  it("asks first for the git identity while user.name or user.email is unset, with what is set", () => {
    const noEmail: RepoScan = { ...bare, identity: { name: "Ada" } }
    const plan = onboardingPlan(noEmail, {}, {}, {})
    expect(plan.map((q) => q.id)).toEqual(["identity", "source", "pr", "base", "claude", "adr", "glossary"])
    expect(plan[0]).toEqual({
      id: "identity",
      options: [{ value: "repo" }],
      recommended: "repo",
      reason: { kind: "identity", name: "Ada" }
    })
  })

  it("asks nothing about git for a repository with an identity, commits or not", () => {
    expect(onboardingPlan({ ...bare, hasCommits: false }, {}, {}, {}).map((q) => q.id)).toEqual([
      "source",
      "pr",
      "base",
      "claude",
      "adr",
      "glossary"
    ])
  })
})
