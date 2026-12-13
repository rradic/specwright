import { describe, expect, test } from "vitest"
import {
  DEFAULT_INCLUSION,
  defaultSkillInclusion,
  estimateTokens,
  type InclusionItem,
  type InclusionRole,
  renderRolesMap,
  resolveInclusion,
  rolesMapDrifted,
  skillIncluded,
  TOKEN_WARNING
} from "./index.js"

const item = (over: Partial<InclusionItem> & Pick<InclusionItem, "path" | "title">): InclusionItem => ({
  scope: "project",
  kind: "doc",
  inclusion: DEFAULT_INCLUSION,
  ...over
})

const adr = item({ kind: "adr", path: "docs/adr/0014-use-sqlite.md", title: "Use SQLite" })
const ui = item({
  kind: "rule",
  path: ".specwright/agent-rules/ui.md",
  title: "How we build UI",
  inclusion: { include: "always", roles: ["implementer", "reviewer"] }
})
const billing = item({
  scope: "global",
  path: "knowledge/billing.md",
  title: "Billing domain",
  inclusion: { include: "never", roles: ["chat"] }
})

const paths = (items: readonly { item: InclusionItem }[]) => items.map((r) => r.item.path)

describe("resolveInclusion", () => {
  test("defaults to When mentioned for every role", () => {
    expect(DEFAULT_INCLUSION).toEqual({ include: "mentioned", roles: ["chat", "implementer", "reviewer", "fixer"] })
  })

  test("gives an Always item to its roles only, whatever the text", () => {
    expect(paths(resolveInclusion([ui], "implementer", ""))).toEqual([".specwright/agent-rules/ui.md"])
    expect(paths(resolveInclusion([ui], "reviewer", "nothing relevant"))).toEqual([".specwright/agent-rules/ui.md"])
    expect(resolveInclusion([ui], "chat", "")).toEqual([])
    expect(resolveInclusion([ui], "fixer", "")).toEqual([])
  })

  test("never gives a Never item, even when the text names it", () => {
    expect(resolveInclusion([billing], "chat", "See Billing domain and billing.md")).toEqual([])
  })

  test("gives a mentioned item when the text names an ADR by its number, either spelling, any case", () => {
    expect(resolveInclusion([adr], "reviewer", "Follow ADR 0014 here.")).toEqual([{ item: adr, reason: "mentioned" }])
    expect(paths(resolveInclusion([adr], "reviewer", "per ADR-0014"))).toEqual([adr.path])
    expect(paths(resolveInclusion([adr], "reviewer", "per adr 0014."))).toEqual([adr.path])
    expect(resolveInclusion([adr], "reviewer", "ADR 00145 and ADR 0013")).toEqual([])
  })

  test("only an ADR has a number: a doc whose name starts with digits is not matched by 'ADR <n>'", () => {
    const notes = item({ path: "docs/0014-notes.md", title: "Notes" })
    expect(resolveInclusion([notes], "chat", "ADR 0014")).toEqual([])
  })

  test("gives a mentioned item when the text names its file, by name with .md, any case, not by its bare stem", () => {
    expect(paths(resolveInclusion([adr], "chat", "read 0014-use-sqlite.md first"))).toEqual([adr.path])
    expect(paths(resolveInclusion([adr], "chat", "read 0014-Use-SQLite.MD first"))).toEqual([adr.path])
    expect(resolveInclusion([adr], "chat", "read 0014-use-sqlite first")).toEqual([])
    const rule = item({ kind: "rule", path: ".specwright/agent-rules/ui.md", title: "How we build UI" })
    expect(paths(resolveInclusion([rule], "chat", "Follow ui.md."))).toEqual([rule.path])
    expect(resolveInclusion([rule], "chat", "Mind the UI rules.")).toEqual([])
    expect(resolveInclusion([rule], "chat", "Build it quickly.")).toEqual([])
  })

  test("gives a mentioned item when the text names its title, any case, as whole words", () => {
    expect(paths(resolveInclusion([adr], "fixer", "We decided to use sqlite."))).toEqual([adr.path])
    expect(resolveInclusion([adr], "fixer", "We decided to use sqlite3.")).toEqual([])
  })

  test("a mentioned item goes only to its roles", () => {
    const chatOnly = item({ path: "docs/brief.md", title: "The brief", inclusion: { include: "mentioned", roles: ["chat"] } })
    expect(paths(resolveInclusion([chatOnly], "chat", "see the brief"))).toEqual(["docs/brief.md"])
    expect(resolveInclusion([chatOnly], "implementer", "see the brief")).toEqual([])
  })

  test("gives an item that is Always and mentioned once, as Always", () => {
    const always = item({
      kind: "adr",
      path: "docs/adr/0014-use-sqlite.md",
      title: "Use SQLite",
      inclusion: { include: "always", roles: ["chat"] }
    })
    expect(resolveInclusion([always, always], "chat", "ADR 0014, use SQLite")).toEqual([{ item: always, reason: "always" }])
  })

  test("keeps a project and a global item with the same path apart", () => {
    const project = item({ path: "billing.md", title: "Billing" })
    const global = item({ scope: "global", path: "billing.md", title: "Billing" })
    expect(resolveInclusion([project, global], "chat", "billing")).toHaveLength(2)
  })
})

describe("estimateTokens", () => {
  const sized = (chars: number, inclusion: InclusionItem["inclusion"]) => ({ inclusion, content: "x".repeat(chars) })

  test("counts each role's Always items at four characters a token", () => {
    const estimate = estimateTokens([
      sized(400, { include: "always", roles: ["implementer", "reviewer"] }),
      sized(40, { include: "always", roles: ["implementer"] }),
      sized(4000, { include: "mentioned", roles: ["implementer"] }),
      sized(4000, { include: "never", roles: ["chat"] })
    ])
    expect(estimate).toEqual({
      chat: { tokens: 0, over: false },
      implementer: { tokens: 110, over: false },
      reviewer: { tokens: 100, over: false },
      fixer: { tokens: 0, over: false }
    })
  })

  test("flags a role over 20k tokens, not one at exactly 20k", () => {
    expect(TOKEN_WARNING).toBe(20_000)
    expect(estimateTokens([sized(80_000, { include: "always", roles: ["chat"] })]).chat).toEqual({ tokens: 20_000, over: false })
    expect(estimateTokens([sized(80_004, { include: "always", roles: ["chat"] })]).chat).toEqual({ tokens: 20_001, over: true })
  })
})

describe("skill inclusion (#78)", () => {
  test("a project skill is on for chat and every build role by default", () => {
    const set = defaultSkillInclusion("project")
    expect(["chat", "implementer", "reviewer", "fixer"].filter((r) => skillIncluded(set, r as InclusionRole))).toEqual([
      "chat",
      "implementer",
      "reviewer",
      "fixer"
    ])
  })

  test("a global or plugin skill is on for chat and off for the build roles by default", () => {
    for (const scope of ["global", "plugin"] as const) {
      const set = defaultSkillInclusion(scope)
      expect(skillIncluded(set, "chat")).toBe(true)
      expect(skillIncluded(set, "implementer")).toBe(false)
      expect(skillIncluded(set, "reviewer")).toBe(false)
      expect(skillIncluded(set, "fixer")).toBe(false)
    }
  })

  test("a skill switched off reaches no role, whatever roles it keeps", () => {
    expect(skillIncluded({ include: "never", roles: ["chat", "implementer"] }, "chat")).toBe(false)
    expect(skillIncluded({ include: "always", roles: ["implementer"] }, "implementer")).toBe(true)
    expect(skillIncluded({ include: "always", roles: ["implementer"] }, "chat")).toBe(false)
  })
})

describe("roles map (#79)", () => {
  const glossary = item({ kind: "glossary", path: "GLOSSARY.md", title: "Glossary", inclusion: { include: "never", roles: [] } })
  const items = [ui, adr, billing, glossary]

  test("lists each build role's Always and When mentioned project documents, with what mentions them", () => {
    expect(renderRolesMap(items)).toBe(
      [
        "<!-- Generated by Specwright from project.yaml's inclusion settings: edit them in the Library, not this file. -->",
        "# Roles",
        "",
        "Which project documents each build role reads (ADR 0008).",
        "",
        "## Implementer",
        "",
        "Always reads:",
        "",
        "- `.specwright/agent-rules/ui.md`: How we build UI",
        "",
        "Reads when mentioned:",
        "",
        "- `docs/adr/0014-use-sqlite.md`: Use SQLite, when a ticket or its spec mentions “ADR 0014”, “0014-use-sqlite.md” or “Use SQLite”",
        "",
        "## Reviewer",
        "",
        "Always reads:",
        "",
        "- `.specwright/agent-rules/ui.md`: How we build UI",
        "",
        "Reads when mentioned:",
        "",
        "- `docs/adr/0014-use-sqlite.md`: Use SQLite, when a ticket or its spec mentions “ADR 0014”, “0014-use-sqlite.md” or “Use SQLite”",
        "",
        "## Fixer",
        "",
        "Always reads:",
        "",
        "- Nothing",
        "",
        "Reads when mentioned:",
        "",
        "- `docs/adr/0014-use-sqlite.md`: Use SQLite, when a ticket or its spec mentions “ADR 0014”, “0014-use-sqlite.md” or “Use SQLite”",
        ""
      ].join("\n")
    )
  })

  test("leaves global items out", () => {
    const global = item({
      scope: "global",
      path: "knowledge/pricing.md",
      title: "Pricing",
      inclusion: { include: "always", roles: ["implementer"] }
    })
    expect(renderRolesMap([global])).toBe(renderRolesMap([]))
    expect(renderRolesMap([global])).not.toContain("pricing")
  })

  test("drift: a hand edit differs, the same render (line endings aside) does not, and no file is no drift", () => {
    const rendered = renderRolesMap(items)
    expect(rolesMapDrifted(rendered, items)).toBe(false)
    expect(rolesMapDrifted(rendered.replaceAll("\n", "\r\n"), items)).toBe(false)
    expect(rolesMapDrifted(`${rendered}- \`docs/extra.md\`\n`, items)).toBe(true)
    expect(rolesMapDrifted(rendered, [adr])).toBe(true)
    expect(rolesMapDrifted(undefined, items)).toBe(false)
  })
})
