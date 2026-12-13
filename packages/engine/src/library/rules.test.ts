import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { Invalid } from "../tracker.js"
import type { AgentLayout } from "./layout.js"
import { listRules, listSkills, readRule, readSkill } from "./rules.js"

let root: string
let home: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "specwright-rules-"))
  home = await mkdtemp(join(tmpdir(), "specwright-home-"))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

const put = async (base: string, path: string, text: string) => {
  await mkdir(dirname(join(base, path)), { recursive: true })
  await writeFile(join(base, path), text)
}

/** The engine's default prompts, as shipped (ADR 0004). */
const DEFAULTS = new URL("../prompts/defaults/", import.meta.url)

describe("listRules", () => {
  it("groups what Claude Code always loads: CLAUDE.md, nested CLAUDE.md, @ imports, .claude/rules and their ~/.claude counterparts", async () => {
    await put(root, "CLAUDE.md", "# House\n\nSee @docs/agents/domain.md and mail me@example.com.\n\n```\n@docs/in-code.md\n```\n")
    await put(root, "docs/agents/domain.md", "# Domain\n\nAlso @../extra.md\n")
    await put(root, "docs/extra.md", "# Extra\n")
    await put(root, "docs/in-code.md", "# Not imported\n")
    await put(root, "packages/core/CLAUDE.md", "# Core rules\n")
    await put(root, "node_modules/x/CLAUDE.md", "# A dependency's\n")
    await put(root, ".claude/rules/ui.md", "# UI rules\n")
    await put(home, ".claude/CLAUDE.md", "# Mine\n\n@~/notes/style.md\n")
    await put(home, "notes/style.md", "# Style\n")
    await put(home, ".claude/rules/solid.md", "Follow SOLID.\n")

    const rules = await listRules({ root, home })

    expect(rules.filter((r) => r.group === "claude")).toEqual([
      { group: "claude", scope: "project", path: ".claude/rules/ui.md", title: "UI rules" },
      { group: "claude", scope: "project", path: "CLAUDE.md", title: "House" },
      { group: "claude", scope: "project", path: "docs/agents/domain.md", title: "Domain" },
      { group: "claude", scope: "project", path: "docs/extra.md", title: "Extra" },
      { group: "claude", scope: "project", path: "packages/core/CLAUDE.md", title: "Core rules" },
      { group: "claude", scope: "global", path: ".claude/CLAUDE.md", title: "Mine" },
      { group: "claude", scope: "global", path: ".claude/rules/solid.md", title: "solid" },
      { group: "claude", scope: "global", path: "notes/style.md", title: "Style" }
    ])
  })

  it("lists the agent rules of the project and of the user", async () => {
    await put(root, ".specwright/agent-rules/ui.md", "# How we build UI\n")
    await put(home, ".specwright/agent-rules/solid.md", "# SOLID\n")

    const rules = await listRules({ root, home })

    expect(rules.filter((r) => r.group === "agent")).toEqual([
      { group: "agent", scope: "project", path: ".specwright/agent-rules/ui.md", title: "How we build UI" },
      { group: "agent", scope: "global", path: ".specwright/agent-rules/solid.md", title: "SOLID" }
    ])
  })

  it("shows each build prompt as the engine's default or the project's customized copy (ADR 0004)", async () => {
    await put(root, ".specwright/prompts/reviewer.md", "Review it my way.\n")
    await put(root, ".specwright/rules.md", "Our rules.\n")

    const rules = await listRules({ root, home })

    expect(rules.filter((r) => r.group === "build")).toEqual([
      { group: "build", prompt: "implementer", state: "default", scope: "engine", path: "implementer.md", defaultChanged: false },
      {
        group: "build",
        prompt: "reviewer",
        state: "customized",
        scope: "project",
        path: ".specwright/prompts/reviewer.md",
        defaultChanged: false
      },
      { group: "build", prompt: "fixer", state: "default", scope: "engine", path: "fixer.md", defaultChanged: false },
      { group: "build", prompt: "rules", state: "customized", scope: "project", path: ".specwright/rules.md", defaultChanged: false }
    ])
  })

  it("reads a listed rule, the engine's default for a default build prompt, and refuses anything unlisted", async () => {
    await put(root, "CLAUDE.md", "# House\n")
    await put(home, ".specwright/agent-rules/solid.md", "# SOLID\n")

    expect(await readRule({ root, home }, "project", "CLAUDE.md")).toMatchObject({ content: "# House\n" })
    expect(await readRule({ root, home }, "global", ".specwright/agent-rules/solid.md")).toMatchObject({ content: "# SOLID\n" })
    expect(await readRule({ root, home }, "engine", "fixer.md")).toMatchObject({
      content: await readFile(new URL("fixer.md", DEFAULTS), "utf8")
    })
    await expect(readRule({ root, home }, "project", "package.json")).rejects.toBeInstanceOf(Invalid)
  })
})

describe("imports in punctuation", () => {
  it("follows a parenthesised or quoted @ import, and lists an imported agent rule once, as always loaded", async () => {
    await put(root, "CLAUDE.md", 'See (@docs/x.md) and "@.specwright/agent-rules/ui.md".\n')
    await put(root, "docs/x.md", "# X\n")
    await put(root, ".specwright/agent-rules/ui.md", "# UI\n")

    const rules = await listRules({ root, home })

    expect(rules.filter((r) => r.path !== "CLAUDE.md" && r.group !== "build").map((r) => `${r.group}:${r.path}`)).toEqual([
      "claude:.specwright/agent-rules/ui.md",
      "claude:docs/x.md"
    ])
  })
})

describe("listSkills", () => {
  it("lists skills and commands by scope with their frontmatter description, plugin skills read-only", async () => {
    await put(
      root,
      ".claude/skills/grill-with-docs/SKILL.md",
      "---\nname: grill-with-docs\ndescription: Grill a plan against the docs\n---\nBody\n"
    )
    await put(root, ".claude/commands/to-tickets.md", "---\ndescription: Split a spec into tickets\n---\nBody\n")
    await put(root, ".claude/commands/git/sync.md", "No frontmatter here.\n")
    await put(home, ".claude/skills/tdd/SKILL.md", "---\ndescription: 'Red, green, refactor'\n---\n")
    await put(home, ".claude/commands/standup.md", "---\ndescription: Write my standup\n---\n")
    const install = (name: string, version: string) => ({
      scope: "user",
      version,
      installPath: join(home, `.claude/plugins/cache/market/${name}/${version}`)
    })
    await put(
      home,
      ".claude/plugins/installed_plugins.json",
      JSON.stringify({
        version: 2,
        plugins: { "review-kit@market": [install("review-kit", "1.10.0")], "off-kit@market": [install("off-kit", "1.0.0")] }
      })
    )
    await put(home, ".claude/settings.json", JSON.stringify({ enabledPlugins: { "review-kit@market": true, "off-kit@market": false } }))
    await put(home, ".claude/plugins/cache/market/review-kit/1.10.0/skills/deep-review/SKILL.md", "---\ndescription: Review deeply\n---\n")
    await put(home, ".claude/plugins/cache/market/review-kit/1.0.0/skills/deep-review/SKILL.md", "---\ndescription: Old\n---\n")
    await put(home, ".claude/plugins/cache/market/off-kit/1.0.0/skills/hidden/SKILL.md", "---\ndescription: Disabled\n---\n")
    await put(home, ".claude/plugins/marketplaces/market/plugins/other/skills/never/SKILL.md", "---\ndescription: Not installed\n---\n")

    const skills = await listSkills({ root, home })

    expect(skills).toEqual([
      {
        scope: "project",
        kind: "skill",
        name: "grill-with-docs",
        path: ".claude/skills/grill-with-docs/SKILL.md",
        description: "Grill a plan against the docs",
        readOnly: false
      },
      { scope: "project", kind: "command", name: "git:sync", path: ".claude/commands/git/sync.md", readOnly: false },
      {
        scope: "project",
        kind: "command",
        name: "to-tickets",
        path: ".claude/commands/to-tickets.md",
        description: "Split a spec into tickets",
        readOnly: false
      },
      {
        scope: "global",
        kind: "skill",
        name: "tdd",
        path: ".claude/skills/tdd/SKILL.md",
        description: "Red, green, refactor",
        readOnly: false
      },
      {
        scope: "global",
        kind: "command",
        name: "standup",
        path: ".claude/commands/standup.md",
        description: "Write my standup",
        readOnly: false
      },
      {
        scope: "plugin",
        kind: "skill",
        name: "deep-review",
        plugin: "review-kit",
        path: ".claude/plugins/cache/market/review-kit/1.10.0/skills/deep-review/SKILL.md",
        description: "Review deeply",
        readOnly: true
      }
    ])
  })

  it("lists no plugin skills when the agent has no record of installed plugins", async () => {
    await put(home, ".claude/plugins/marketplaces/m/plugins/p/skills/x/SKILL.md", "---\ndescription: X\n---\n")
    expect(await listSkills({ root, home })).toEqual([])
  })

  it("reads a listed skill and refuses anything unlisted", async () => {
    await put(home, ".claude/skills/tdd/SKILL.md", "---\ndescription: TDD\n---\nRed first.\n")

    expect(await readSkill({ root, home }, "global", ".claude/skills/tdd/SKILL.md")).toEqual({
      content: "---\ndescription: TDD\n---\nRed first.\n"
    })
    await expect(readSkill({ root, home }, "global", ".claude/settings.json")).rejects.toBeInstanceOf(Invalid)
  })
})

describe("a layout is data", () => {
  const OTHER: AgentLayout = {
    agent: "other",
    project: { instructions: "AGENTS.md", rules: ".agent/rules", skills: ".agent/skills", commands: ".agent/prompts" },
    global: {
      instructions: ".agent/AGENTS.md",
      rules: ".agent/rules",
      skills: ".agent/skills",
      commands: ".agent/prompts",
      installedPlugins: ".agent/plugins.json",
      settings: ".agent/settings.json",
      pluginSkills: "skills"
    },
    skillFile: "SKILL.md"
  }

  it("lists rules and skills from the folders a layout names, and not Claude Code's", async () => {
    await put(root, "CLAUDE.md", "# Claude's\n")
    await put(root, ".claude/skills/claude-only/SKILL.md", "---\ndescription: no\n---\n")
    await put(root, "AGENTS.md", "# Agents\n")
    await put(root, "lib/AGENTS.md", "# Lib agents\n")
    await put(root, ".agent/rules/style.md", "# Style\n")
    await put(root, ".agent/skills/plan/SKILL.md", "---\ndescription: Plan it\n---\n")
    await put(home, ".agent/prompts/hello.md", "---\ndescription: Say hello\n---\n")

    const rules = await listRules({ root, home, layout: OTHER })
    const skills = await listSkills({ root, home, layout: OTHER })

    expect(rules.filter((r) => r.group === "claude").map((r) => r.path)).toEqual([".agent/rules/style.md", "AGENTS.md", "lib/AGENTS.md"])
    expect(skills.map((s) => `${s.scope}:${s.name}`)).toEqual(["project:plan", "global:hello"])
  })
})
