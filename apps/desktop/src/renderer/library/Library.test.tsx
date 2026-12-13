import { QueryClient } from "@tanstack/react-query"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { KnowledgeDocument, KnowledgeList, RuleItem, SkillItem } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { ProjectData } from "../data/ProjectData"
import { Library } from "./Library"

const PROJECT = "/repos/app"

const LOOKED: KnowledgeList["looked"] = {
  adr: { path: "docs/adr/", found: true },
  glossary: { path: "GLOSSARY.md", found: true },
  knowledge: { paths: ["docs/"], found: true },
  global: "/home/u/.specwright/knowledge"
}

const KNOWLEDGE: KnowledgeList = {
  items: [
    { scope: "project", kind: "adr", path: "docs/adr/0002-one-spec-per-lane.md", title: "One spec per lane" },
    { scope: "project", kind: "adr", path: "docs/adr/0008-knowledge-by-injection.md", title: "Knowledge by injection" },
    { scope: "project", kind: "glossary", path: "GLOSSARY.md", title: "Specwright" },
    { scope: "project", kind: "doc", path: "docs/brief.md", title: "The brief" },
    { scope: "global", kind: "doc", path: "billing.md", title: "Billing domain" }
  ],
  looked: LOOKED
}

const DOCUMENTS: Record<string, KnowledgeDocument> = {
  "docs/adr/0008-knowledge-by-injection.md": {
    content: "# Knowledge by injection\n\nEach **ticket** gets its knowledge.",
    adr: {
      status: "Accepted",
      citedBy: {
        ok: true,
        items: [
          { number: 70, kind: "spec", title: "Spec: Library" },
          { number: 71, kind: "ticket", title: "Library 01" }
        ]
      },
      terms: ["Ticket", "Lane"]
    }
  },
  "docs/adr/0002-one-spec-per-lane.md": {
    content: "# One spec per lane\n\nA lane carries one spec.",
    adr: { citedBy: { ok: true, items: [] }, terms: [] }
  },
  "docs/brief.md": { content: "# The brief\n\nWhat Specwright is." }
}

const RULES: RuleItem[] = [
  { group: "claude", scope: "project", path: "CLAUDE.md", title: "Specwright" },
  { group: "claude", scope: "project", path: "packages/core/CLAUDE.md", title: "Core" },
  { group: "claude", scope: "global", path: ".claude/CLAUDE.md", title: "Mine" },
  { group: "agent", scope: "project", path: ".specwright/agent-rules/ui.md", title: "How we build UI" },
  { group: "agent", scope: "global", path: ".specwright/agent-rules/solid.md", title: "SOLID" },
  { group: "build", prompt: "implementer", state: "default", scope: "engine", path: "implementer.md" },
  { group: "build", prompt: "reviewer", state: "customized", scope: "project", path: ".specwright/prompts/reviewer.md" },
  { group: "build", prompt: "fixer", state: "default", scope: "engine", path: "fixer.md" },
  { group: "build", prompt: "rules", state: "default", scope: "engine", path: "rules.md" }
]

const SKILLS: SkillItem[] = [
  {
    scope: "project",
    kind: "skill",
    name: "grill-with-docs",
    path: ".claude/skills/grill-with-docs/SKILL.md",
    description: "Grill a plan against the docs",
    readOnly: false
  },
  { scope: "project", kind: "command", name: "to-tickets", path: ".claude/commands/to-tickets.md", readOnly: false },
  {
    scope: "global",
    kind: "skill",
    name: "tdd",
    path: ".claude/skills/tdd/SKILL.md",
    description: "Red, green, refactor",
    readOnly: false
  },
  {
    scope: "plugin",
    kind: "skill",
    name: "deep-review",
    plugin: "review-kit",
    path: ".claude/plugins/review-kit/skills/deep-review/SKILL.md",
    description: "Review deeply",
    readOnly: true
  }
]

function renderLibrary(overrides: FakeBridgeImpl = {}) {
  const asked: string[] = []
  const bridge = createFakeBridge({
    knowledge: async () => KNOWLEDGE,
    rules: async () => RULES,
    skills: async () => SKILLS,
    ruleDocument: async ({ scope, path }) => {
      asked.push(`rule ${scope}:${path}`)
      return { content: `# ${path}\n\nThe rule's text.` }
    },
    skillDocument: async ({ scope, path }) => {
      asked.push(`skill ${scope}:${path}`)
      return { content: `# ${path}\n\nThe skill's text.` }
    },
    knowledgeDocument: async ({ scope, path }) => {
      asked.push(`${scope}:${path}`)
      const doc = DOCUMENTS[path]
      if (doc === undefined) throw new Error(`no ${path}`)
      return doc
    },
    ...overrides
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <BridgeProvider bridge={bridge}>
      <ProjectData project={PROJECT} client={client}>
        <Library />
      </ProjectData>
    </BridgeProvider>
  )
  return { asked }
}

const titles = (group: HTMLElement) =>
  within(group)
    .getAllByRole("button")
    .map((b) => b.firstChild?.textContent)

const listed = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((li) => li.textContent)

describe("Library", () => {
  it("shows the Knowledge, Rules and Skills tabs with their counts, Knowledge first", async () => {
    renderLibrary()

    expect(await screen.findByRole("tab", { name: "Knowledge 5" })).toHaveProperty("ariaSelected", "true")
    expect(await screen.findByRole("tab", { name: "Rules 9" })).toBeTruthy()
    expect(await screen.findByRole("tab", { name: "Skills 4" })).toBeTruthy()
  })

  it("groups the knowledge by Project and Global", async () => {
    renderLibrary()

    const project = await screen.findByRole("region", { name: "Project" })
    expect(titles(project)).toEqual(["One spec per lane", "Knowledge by injection", "Specwright", "The brief"])
    expect(titles(screen.getByRole("region", { name: "Global" }))).toEqual(["Billing domain"])
  })

  it("filters the list by title or path, and says when nothing matches", async () => {
    renderLibrary()
    await screen.findByRole("region", { name: "Project" })

    fireEvent.change(screen.getByRole("searchbox", { name: "Filter" }), { target: { value: "LANE" } })
    expect(titles(screen.getByRole("region", { name: "Project" }))).toEqual(["One spec per lane"])
    expect(screen.queryByRole("region", { name: "Global" })).toBeNull()

    fireEvent.change(screen.getByRole("searchbox", { name: "Filter" }), { target: { value: "billing.md" } })
    expect(titles(screen.getByRole("region", { name: "Global" }))).toEqual(["Billing domain"])

    fireEvent.change(screen.getByRole("searchbox", { name: "Filter" }), { target: { value: "zzz" } })
    expect(screen.getByText("Nothing matches “zzz”.")).toBeTruthy()
  })

  it("previews a selected document as rendered markdown", async () => {
    const { asked } = renderLibrary()

    fireEvent.click(await screen.findByRole("button", { name: /The brief/ }))

    const preview = await screen.findByRole("region", { name: "Preview" })
    expect(await within(preview).findByRole("heading", { name: "The brief", level: 1 })).toBeTruthy()
    expect(within(preview).getByText("What Specwright is.")).toBeTruthy()
    expect(within(preview).queryByText("Cited by")).toBeNull()
    expect(asked).toEqual(["project:docs/brief.md"])
  })

  it("shows an ADR's status, the specs and tickets citing it and the glossary terms it uses", async () => {
    renderLibrary()

    fireEvent.click(await screen.findByRole("button", { name: /Knowledge by injection/ }))

    const preview = await screen.findByRole("region", { name: "Preview" })
    expect(await within(preview).findByText("Status: Accepted")).toBeTruthy()
    expect(listed(within(preview).getByRole("list", { name: "Cited by" }))).toEqual(["#70 Spec: Library", "#71 Library 01"])
    expect(listed(within(preview).getByRole("list", { name: "Glossary terms" }))).toEqual(["Ticket", "Lane"])
  })

  it("shows no status for an ADR that states none, and says nothing cites it", async () => {
    renderLibrary()

    fireEvent.click(await screen.findByRole("button", { name: /One spec per lane/ }))

    const preview = await screen.findByRole("region", { name: "Preview" })
    expect(await within(preview).findByText("No spec or ticket cites it.")).toBeTruthy()
    expect(within(preview).queryByText(/^Status:/)).toBeNull()
    expect(within(preview).getByText("Uses no glossary term.")).toBeTruthy()
  })

  it("says why Cited by is unknown when the tracker couldn't be read", async () => {
    renderLibrary({
      knowledgeDocument: async () => ({
        content: "# ADR",
        adr: { citedBy: { ok: false, reason: "GitHub is down" }, terms: [] }
      })
    })

    fireEvent.click(await screen.findByRole("button", { name: /One spec per lane/ }))

    expect(await screen.findByText("Can't read the specs and tickets: GitHub is down")).toBeTruthy()
  })

  it("says, for a project with no ADR folder, no glossary and no docs, where Specwright looked and that paths in Settings changes it", async () => {
    renderLibrary({
      knowledge: async () => ({
        items: [],
        looked: {
          adr: { path: "docs/adr/", found: false },
          glossary: { path: "GLOSSARY.md", found: false },
          knowledge: { paths: ["docs/", "notes/"], found: false },
          global: "/home/u/.specwright/knowledge"
        }
      })
    })

    const project = await screen.findByRole("region", { name: "Project" })
    expect(within(project).getByText("No ADR folder at docs/adr/. Change paths.adr in Settings.")).toBeTruthy()
    expect(within(project).getByText("No glossary at GLOSSARY.md. Change paths.glossary in Settings.")).toBeTruthy()
    expect(within(project).getByText("No docs under docs/, notes/. Change paths.knowledge in Settings.")).toBeTruthy()
    expect(screen.getByText("No global knowledge in /home/u/.specwright/knowledge.")).toBeTruthy()
    expect(screen.getByRole("tab", { name: "Knowledge 0" })).toBeTruthy()
  })

  it("names only what is missing when some knowledge was found", async () => {
    renderLibrary({ knowledge: async () => ({ ...KNOWLEDGE, looked: { ...LOOKED, glossary: { path: "TERMS.md", found: false } } }) })

    const project = await screen.findByRole("region", { name: "Project" })
    expect(within(project).getByText("No glossary at TERMS.md. Change paths.glossary in Settings.")).toBeTruthy()
    expect(within(project).queryByText(/No ADR folder/)).toBeNull()
    expect(within(project).queryByText(/No docs under/)).toBeNull()
  })

  it("shows the reason the knowledge couldn't be read", async () => {
    renderLibrary({
      knowledge: async () => {
        throw new Error("Invalid paths.knowledge in project.yaml")
      }
    })

    expect(await screen.findByText("Invalid paths.knowledge in project.yaml")).toBeTruthy()
  })
})

const rows = (group: HTMLElement) =>
  within(group)
    .getAllByRole("button")
    .map((b) => b.textContent)

describe("Library: Rules", () => {
  it("shows the three groups, Claude Code's labelled as always loaded, build prompts as Default (engine) or Customized", async () => {
    renderLibrary()
    fireEvent.click(await screen.findByRole("tab", { name: "Rules 9" }))

    const claude = await screen.findByRole("region", { name: "Claude Code always loads this" })
    expect(rows(claude)).toEqual(["SpecwrightCLAUDE.md", "Corepackages/core/CLAUDE.md", "MineGlobal~/.claude/CLAUDE.md"])
    expect(rows(screen.getByRole("region", { name: "Agent rules" }))).toEqual([
      "How we build UI.specwright/agent-rules/ui.md",
      "SOLIDGlobal~/.specwright/agent-rules/solid.md"
    ])
    expect(rows(screen.getByRole("region", { name: "Build prompts" }))).toEqual([
      "ImplementerDefault (engine)",
      "ReviewerCustomized.specwright/prompts/reviewer.md",
      "FixerDefault (engine)",
      "Build rules (engine)Default (engine)"
    ])
  })

  it("previews a selected rule, saying Claude Code always loads it", async () => {
    const { asked } = renderLibrary()
    fireEvent.click(await screen.findByRole("tab", { name: "Rules 9" }))

    fireEvent.click(await screen.findByRole("button", { name: /Core/ }))

    const preview = await screen.findByRole("region", { name: "Preview" })
    expect(await within(preview).findByText("The rule's text.")).toBeTruthy()
    expect(within(preview).getByText("Claude Code always loads this")).toBeTruthy()
    expect(asked).toEqual(["rule project:packages/core/CLAUDE.md"])
  })

  it("previews a default build prompt from the engine", async () => {
    const { asked } = renderLibrary()
    fireEvent.click(await screen.findByRole("tab", { name: "Rules 9" }))

    fireEvent.click(await screen.findByRole("button", { name: /Fixer/ }))

    const preview = await screen.findByRole("region", { name: "Preview" })
    expect(await within(preview).findByText("The rule's text.")).toBeTruthy()
    expect(within(preview).getByText("Default (engine)")).toBeTruthy()
    expect(asked).toEqual(["rule engine:fixer.md"])
  })

  it("says where it looked when there are no Claude Code rules and no agent rules", async () => {
    renderLibrary({ rules: async () => RULES.filter((r) => r.group === "build") })
    fireEvent.click(await screen.findByRole("tab", { name: "Rules 4" }))

    expect(
      within(screen.getByRole("region", { name: "Claude Code always loads this" })).getByText(
        "No CLAUDE.md, .claude/rules/ or ~/.claude/ rules."
      )
    ).toBeTruthy()
    expect(
      within(screen.getByRole("region", { name: "Agent rules" })).getByText(
        "No agent rules in .specwright/agent-rules/ or ~/.specwright/agent-rules/."
      )
    ).toBeTruthy()
  })
})

describe("Library: Skills", () => {
  it("groups skills by Project, Global and Plugins with their descriptions, plugin skills read-only", async () => {
    renderLibrary()
    fireEvent.click(await screen.findByRole("tab", { name: "Skills 4" }))

    expect(rows(await screen.findByRole("region", { name: "Project" }))).toEqual([
      "/grill-with-docsGrill a plan against the docs",
      "/to-ticketsCommandNo description."
    ])
    expect(rows(screen.getByRole("region", { name: "Global" }))).toEqual(["/tddRed, green, refactor"])
    expect(rows(screen.getByRole("region", { name: "Plugins" }))).toEqual(["/review-kit:deep-reviewRead-onlyReview deeply"])
  })

  it("previews a selected skill", async () => {
    const { asked } = renderLibrary()
    fireEvent.click(await screen.findByRole("tab", { name: "Skills 4" }))

    fireEvent.click(await screen.findByRole("button", { name: /tdd/ }))

    expect(await within(await screen.findByRole("region", { name: "Preview" })).findByText("The skill's text.")).toBeTruthy()
    expect(asked).toEqual(["skill global:.claude/skills/tdd/SKILL.md"])
  })

  it("says, for each scope without skills, where it looked", async () => {
    renderLibrary({ skills: async () => [] })
    fireEvent.click(await screen.findByRole("tab", { name: "Skills 0" }))

    expect(await screen.findByText("No skills or commands in .claude/skills/ or .claude/commands/.")).toBeTruthy()
    expect(screen.getByText("No skills or commands in ~/.claude/skills/ or ~/.claude/commands/.")).toBeTruthy()
    expect(screen.getByText("No plugin skills.")).toBeTruthy()
  })

  it("filters skills by name or description", async () => {
    renderLibrary()
    fireEvent.click(await screen.findByRole("tab", { name: "Skills 4" }))
    await screen.findByRole("region", { name: "Project" })

    fireEvent.change(screen.getByRole("searchbox", { name: "Filter" }), { target: { value: "red, green" } })
    expect(rows(screen.getByRole("region", { name: "Global" }))).toEqual(["/tddRed, green, refactor"])
    expect(screen.queryByRole("region", { name: "Project" })).toBeNull()
  })
})
