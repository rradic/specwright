import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { listSkillInclusion, missingGlobalSkills, setSkillInclusion, skillAllowlist, skillsForRole } from "./skill-inclusion.js"

let root: string
let home: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "specwright-skills-"))
  home = await mkdtemp(join(tmpdir(), "specwright-home-"))
  await put(root, ".specwright/project.yaml", "source: local\nbase: main\npr: none\n")
  await put(root, ".claude/skills/grill-with-docs/SKILL.md", "---\nname: grill-with-docs\n---\n")
  await put(root, ".claude/commands/to-tickets.md", "Split the spec.\n")
  await put(home, ".claude/skills/tdd/SKILL.md", "---\nname: tdd\ndescription: Test first\n---\n")
  const installPath = join(home, ".claude/plugins/cache/market/review-kit/1.0.0")
  await put(home, ".claude/plugins/installed_plugins.json", JSON.stringify({ plugins: { "review-kit@market": [{ installPath }] } }))
  await put(home, ".claude/settings.json", JSON.stringify({ enabledPlugins: { "review-kit@market": true } }))
  await put(home, ".claude/plugins/cache/market/review-kit/1.0.0/skills/audit/SKILL.md", "---\nname: audit\n---\n")
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

const put = async (base: string, path: string, text: string) => {
  await mkdir(dirname(join(base, path)), { recursive: true })
  await writeFile(join(base, path), text)
}

const source = () => ({ root, home })
const ALL = ["chat", "implementer", "reviewer", "fixer"] as const
const PLUGIN_SKILL = ".claude/plugins/cache/market/review-kit/1.0.0/skills/audit/SKILL.md"

describe("skill inclusion (#78)", () => {
  it("has the project's skills on for every role and the user's and plugins' on for chat only when nothing is set", async () => {
    expect(await listSkillInclusion(source())).toEqual([
      { scope: "project", path: ".claude/skills/grill-with-docs/SKILL.md", inclusion: { include: "always", roles: ALL } },
      { scope: "project", path: ".claude/commands/to-tickets.md", inclusion: { include: "always", roles: ALL } },
      { scope: "global", path: ".claude/skills/tdd/SKILL.md", inclusion: { include: "always", roles: ["chat"] } },
      { scope: "plugin", path: PLUGIN_SKILL, inclusion: { include: "always", roles: ["chat"] } }
    ])
  })

  it("stores a project skill switched off in local.yaml, not project.yaml, reads it back, and drops it when set back to the default", async () => {
    await setSkillInclusion(source(), "project", ".claude/skills/grill-with-docs/SKILL.md", { include: "never", roles: ALL })

    expect(await readFile(join(root, ".specwright/project.yaml"), "utf8")).not.toContain("grill-with-docs")
    expect(await readFile(join(root, ".specwright/local.yaml"), "utf8")).toContain("grill-with-docs")
    expect((await listSkillInclusion(source()))[0]).toEqual({
      scope: "project",
      path: ".claude/skills/grill-with-docs/SKILL.md",
      inclusion: { include: "never", roles: ALL }
    })

    await setSkillInclusion(source(), "project", ".claude/skills/grill-with-docs/SKILL.md", { include: "always", roles: ALL })
    expect(await readFile(join(root, ".specwright/local.yaml"), "utf8")).not.toContain("grill-with-docs")
  })

  it("stores a global skill by its name, so the setting holds on any machine", async () => {
    await setSkillInclusion(source(), "global", ".claude/skills/tdd/SKILL.md", { include: "always", roles: ["chat", "implementer"] })
    await setSkillInclusion(source(), "plugin", PLUGIN_SKILL, { include: "never", roles: ["chat"] })

    const local = await readFile(join(root, ".specwright/local.yaml"), "utf8")
    expect(local).toContain("tdd: { include: always, roles: [ chat, implementer ] }")
    expect(local).toContain("review-kit:audit: { include: never, roles: [ chat ] }")
    expect(local).not.toContain(home)
  })

  it("refuses a skill the Library doesn't list", async () => {
    await expect(setSkillInclusion(source(), "global", ".claude/skills/nope/SKILL.md", { include: "never", roles: ALL })).rejects.toThrow(
      /not a skill/
    )
  })

  it("names the skills included for the roles as the SDK's allowlist does: a plugin's as plugin:skill", async () => {
    expect(await skillAllowlist(source(), ["chat"])).toEqual(["grill-with-docs", "to-tickets", "tdd", "review-kit:audit"])

    await setSkillInclusion(source(), "global", ".claude/skills/tdd/SKILL.md", { include: "never", roles: ["chat"] })
    await setSkillInclusion(source(), "plugin", PLUGIN_SKILL, { include: "always", roles: ["implementer"] })
    expect(await skillAllowlist(source(), ["chat"])).toEqual(["grill-with-docs", "to-tickets"])
    expect(await skillAllowlist(source(), ["chat", "implementer"])).toEqual(["grill-with-docs", "to-tickets", "review-kit:audit"])
  })

  it("gives a build role only the user's and plugins' skills included for it, with the folder to make available under the agent's home", async () => {
    expect(await skillsForRole(source(), "implementer")).toEqual([])

    await setSkillInclusion(source(), "global", ".claude/skills/tdd/SKILL.md", { include: "always", roles: ["chat", "implementer"] })
    expect(await skillsForRole(source(), "implementer")).toEqual([{ host: join(home, ".claude/skills/tdd"), path: ".claude/skills/tdd" }])
    expect(await skillsForRole(source(), "reviewer")).toEqual([])
  })

  it("reports a global skill named in local.yaml that is not on this machine", async () => {
    await put(
      root,
      ".specwright/local.yaml",
      "skills:\n  global:\n    tdd: { include: always, roles: [chat, implementer] }\n    gone: { include: always, roles: [chat] }\n"
    )
    expect(await missingGlobalSkills(source())).toEqual(["gone"])
  })

  it("mounts two skills sharing a folder name once", async () => {
    await put(home, ".claude/plugins/cache/market/review-kit/1.0.0/skills/tdd/SKILL.md", "---\nname: tdd\n---\n")
    await put(
      root,
      ".specwright/local.yaml",
      "skills:\n  global:\n    tdd: { include: always, roles: [implementer] }\n    review-kit:tdd: { include: always, roles: [implementer] }\n"
    )
    const mounts = await skillsForRole(source(), "implementer")
    expect(mounts.map((m) => m.path)).toEqual([".claude/skills/tdd"])
  })
})
