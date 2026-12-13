import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import type { InclusionView, KnowledgeDocument, KnowledgeList, RuleItem, SkillInclusionEntry, SkillItem } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { Chat } from "../chat/Chat"
import { ProjectData } from "../data/ProjectData"
import { useUiStore } from "../ui/store"
import { Library, WelcomeLibrary } from "./Library"

// Monaco needs a real browser; a textarea stands in for it with the same props.
vi.mock("../artifacts/Editor", () => ({
  CodeEditor: (p: { value: string; readOnly: boolean; label: string; onChange?: (v: string) => void }) => (
    <textarea aria-label={p.label} value={p.value} readOnly={p.readOnly} onChange={(e) => p.onChange?.(e.target.value)} />
  )
}))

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
    hash: "h-0008",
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
    hash: "h-0002",
    adr: { citedBy: { ok: true, items: [] }, terms: [] }
  },
  "docs/brief.md": { content: "# The brief\n\nWhat Specwright is.", hash: "h-brief" }
}

const RULES: RuleItem[] = [
  { group: "claude", scope: "project", path: "CLAUDE.md", title: "Specwright" },
  { group: "claude", scope: "project", path: "packages/core/CLAUDE.md", title: "Core" },
  { group: "claude", scope: "global", path: ".claude/CLAUDE.md", title: "Mine" },
  { group: "agent", scope: "project", path: ".specwright/agent-rules/ui.md", title: "How we build UI" },
  { group: "agent", scope: "global", path: ".specwright/agent-rules/solid.md", title: "SOLID" },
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
  { group: "build", prompt: "rules", state: "default", scope: "engine", path: "rules.md", defaultChanged: false }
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
      return { content: `# ${path}\n\nThe rule's text.`, hash: `h-${path}` }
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
  return { asked, bridge, client }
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
        hash: "h",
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

const ALL_ROLES = ["chat", "implementer", "reviewer", "fixer"] as const
const MENTIONED = { include: "mentioned", roles: ALL_ROLES } as const

const INCLUSION: InclusionView = {
  items: [
    { tab: "knowledge", scope: "project", path: "docs/adr/0002-one-spec-per-lane.md", inclusion: MENTIONED },
    {
      tab: "knowledge",
      scope: "project",
      path: "docs/adr/0008-knowledge-by-injection.md",
      inclusion: { include: "always", roles: ["implementer", "reviewer"] }
    },
    { tab: "knowledge", scope: "project", path: "GLOSSARY.md", inclusion: { include: "always", roles: ALL_ROLES } },
    { tab: "knowledge", scope: "project", path: "docs/brief.md", inclusion: { include: "never", roles: ALL_ROLES } },
    { tab: "knowledge", scope: "global", path: "billing.md", inclusion: { include: "mentioned", roles: ["chat"] } },
    { tab: "rules", scope: "project", path: ".specwright/agent-rules/ui.md", inclusion: { include: "always", roles: ["implementer"] } },
    { tab: "rules", scope: "global", path: ".specwright/agent-rules/solid.md", inclusion: MENTIONED }
  ],
  estimate: {
    chat: { tokens: 1200, over: false },
    implementer: { tokens: 23_456, over: true },
    reviewer: { tokens: 3400, over: false },
    fixer: { tokens: 1200, over: false }
  }
}

describe("Library: Inclusion (#75)", () => {
  const tags = (group: HTMLElement) =>
    within(group)
      .getAllByRole("button")
      .map((b) => b.children[1]?.textContent ?? "")

  it("shows each document's and agent rule's inclusion in short; Claude Code's rules keep their label instead", async () => {
    renderLibrary({ inclusion: async () => INCLUSION })

    const project = await screen.findByRole("region", { name: "Project" })
    await waitFor(() =>
      expect(tags(project)).toEqual(["When mentioned · all roles", "Always · Implementer, Reviewer", "Always · all roles", "Never"])
    )
    expect(tags(screen.getByRole("region", { name: "Global" }))).toEqual(["When mentioned · Chat"])

    fireEvent.click(screen.getByRole("tab", { name: "Rules 9" }))
    expect(rows(await screen.findByRole("region", { name: "Agent rules" }))).toEqual([
      "How we build UIAlways · Implementer.specwright/agent-rules/ui.md",
      "SOLIDGlobalWhen mentioned · all roles~/.specwright/agent-rules/solid.md"
    ])
    expect(rows(screen.getByRole("region", { name: "Claude Code always loads this" }))).toEqual([
      "SpecwrightCLAUDE.md",
      "Corepackages/core/CLAUDE.md",
      "MineGlobal~/.claude/CLAUDE.md"
    ])
  })

  it("shows the Inclusion control for a selected document, and saves a change at once", async () => {
    const saved: unknown[] = []
    let view = INCLUSION
    renderLibrary({
      inclusion: async () => view,
      setInclusion: async (change) => {
        saved.push(change)
        view = {
          ...view,
          items: view.items.map((i) => (i.tab === change.tab && i.path === change.path ? { ...i, inclusion: change.inclusion } : i))
        }
        return undefined
      }
    })
    fireEvent.click(await screen.findByRole("button", { name: /Knowledge by injection/ }))

    const control = await screen.findByRole("group", { name: "Inclusion" })
    const mode = within(control).getByRole("radiogroup", { name: "Mode" })
    expect(within(mode).getByRole("radio", { name: "Always" })).toHaveProperty("checked", true)
    const roles = within(control).getByRole("group", { name: "Roles" })
    expect(
      within(roles)
        .getAllByRole("checkbox")
        .map((c) => [c.parentElement?.textContent, (c as HTMLInputElement).checked])
    ).toEqual([
      ["Chat", false],
      ["Implementer", true],
      ["Reviewer", true],
      ["Fixer", false]
    ])

    fireEvent.click(within(mode).getByRole("radio", { name: "When mentioned" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Knowledge by injection/ }).textContent).toContain("When mentioned · Implementer, Reviewer")
    )
    fireEvent.click(within(roles).getByRole("checkbox", { name: "Chat" }))

    await waitFor(() =>
      expect(saved).toEqual([
        {
          project: PROJECT,
          tab: "knowledge",
          scope: "project",
          path: "docs/adr/0008-knowledge-by-injection.md",
          inclusion: { include: "mentioned", roles: ["implementer", "reviewer"] }
        },
        {
          project: PROJECT,
          tab: "knowledge",
          scope: "project",
          path: "docs/adr/0008-knowledge-by-injection.md",
          inclusion: { include: "mentioned", roles: ["chat", "implementer", "reviewer"] }
        }
      ])
    )
  })

  it("puts an inclusion back, saying why, when it can't be saved", async () => {
    renderLibrary({
      inclusion: async () => INCLUSION,
      setInclusion: async () => {
        throw new Error("project.yaml is not valid YAML")
      }
    })
    fireEvent.click(await screen.findByRole("button", { name: /The brief/ }))
    const control = await screen.findByRole("group", { name: "Inclusion" })

    fireEvent.click(within(control).getByRole("radio", { name: "Always" }))

    expect((await within(control).findByRole("alert")).textContent).toBe("Inclusion not saved, put back: project.yaml is not valid YAML")
    expect(within(control).getByRole("radio", { name: "Never" })).toHaveProperty("checked", true)
  })

  it("shows the control for an agent rule but not for a rule Claude Code always loads", async () => {
    renderLibrary({ inclusion: async () => INCLUSION })
    fireEvent.click(await screen.findByRole("tab", { name: "Rules 9" }))

    fireEvent.click(await screen.findByRole("button", { name: /SOLID/ }))
    expect(await screen.findByRole("group", { name: "Inclusion" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /Core/ }))
    const preview = await screen.findByRole("region", { name: "Preview" })
    expect(within(preview).getByText("Claude Code always loads this")).toBeTruthy()
    expect(screen.queryByRole("group", { name: "Inclusion" })).toBeNull()
  })

  it("shows the counts and each role's estimated Always tokens in the footer, warning about a role over 20k", async () => {
    renderLibrary({ inclusion: async () => INCLUSION })

    const footer = await screen.findByRole("region", { name: "Inclusion estimate" })
    expect(footer.textContent).toContain("3 always · 3 when mentioned · 1 never")
    expect(footer.textContent).toContain("Always tokens (estimated): Chat ~1,200 · Implementer ~23,456 · Reviewer ~3,400 · Fixer ~1,200")
    expect(
      within(footer)
        .getAllByRole("status")
        .map((s) => s.textContent)
    ).toEqual(["⚠ Implementer gets about 23,456 tokens from Always items, over 20,000."])
  })

  it("shows no warning when every role is under 20k", async () => {
    renderLibrary({
      inclusion: async () => ({ ...INCLUSION, estimate: { ...INCLUSION.estimate, implementer: { tokens: 20_000, over: false } } })
    })

    const footer = await screen.findByRole("region", { name: "Inclusion estimate" })
    expect(within(footer).queryByRole("status")).toBeNull()
  })
})

describe("Library: skill inclusion (#78)", () => {
  const ALL = ["chat", "implementer", "reviewer", "fixer"] as const
  /** The engine's defaults: the project's on for every role, the user's and plugins' on for chat only. */
  const DEFAULTS: SkillInclusionEntry[] = [
    { scope: "project", path: ".claude/skills/grill-with-docs/SKILL.md", inclusion: { include: "always", roles: ALL } },
    { scope: "project", path: ".claude/commands/to-tickets.md", inclusion: { include: "always", roles: ALL } },
    { scope: "global", path: ".claude/skills/tdd/SKILL.md", inclusion: { include: "always", roles: ["chat"] } },
    { scope: "plugin", path: ".claude/plugins/review-kit/skills/deep-review/SKILL.md", inclusion: { include: "always", roles: ["chat"] } }
  ]
  const tags = (group: HTMLElement) =>
    within(group)
      .getAllByRole("button")
      .map((b) => b.children[1]?.textContent ?? "")
  const openSkills = async () => fireEvent.click(await screen.findByRole("tab", { name: "Skills 4" }))
  const roleStates = (control: HTMLElement) =>
    within(within(control).getByRole("group", { name: "Roles" }))
      .getAllByRole("checkbox")
      .map((c) => [c.parentElement?.textContent, (c as HTMLInputElement).checked, (c as HTMLInputElement).disabled])

  it("shows each skill's inclusion in its row, the defaults when nothing is set", async () => {
    renderLibrary({ skillInclusion: async () => DEFAULTS })
    await openSkills()

    const project = await screen.findByRole("region", { name: "Project" })
    await waitFor(() => expect(tags(project)).toEqual(["Included · all roles", "CommandIncluded · all roles"]))
    expect(tags(screen.getByRole("region", { name: "Global" }))).toEqual(["Included · Chat"])
    expect(tags(screen.getByRole("region", { name: "Plugins" }))).toEqual(["Read-onlyIncluded · Chat"])
  })

  it("shows a selected global skill switched on for chat and off for the build roles by default", async () => {
    renderLibrary({ skillInclusion: async () => DEFAULTS })
    await openSkills()
    fireEvent.click(await screen.findByRole("button", { name: /\/tdd/ }))

    const control = await screen.findByRole("group", { name: "Inclusion" })
    expect(within(control).getByRole("checkbox", { name: "Include in this project" })).toHaveProperty("checked", true)
    expect(roleStates(control)).toEqual([
      ["Chat", true, false],
      ["Implementer", false, false],
      ["Reviewer", false, false],
      ["Fixer", false, false]
    ])
    expect(within(control).queryByRole("radiogroup")).toBeNull()
  })

  it("saves the switch and the roles at once; a skill switched off keeps its roles, greyed", async () => {
    const saved: unknown[] = []
    let view = DEFAULTS
    renderLibrary({
      skillInclusion: async () => view,
      setSkillInclusion: async (change) => {
        saved.push(change)
        view = view.map((i) => (i.scope === change.scope && i.path === change.path ? { ...i, inclusion: change.inclusion } : i))
        return undefined
      }
    })
    await openSkills()
    fireEvent.click(await screen.findByRole("button", { name: /\/tdd/ }))
    const control = await screen.findByRole("group", { name: "Inclusion" })

    fireEvent.click(within(control).getByRole("checkbox", { name: "Implementer" }))
    await waitFor(() => expect(screen.getByRole("button", { name: /\/tdd/ }).textContent).toContain("Included · Chat, Implementer"))
    fireEvent.click(within(control).getByRole("checkbox", { name: "Include in this project" }))

    await waitFor(() => expect(screen.getByRole("button", { name: /\/tdd/ }).textContent).toContain("Not included"))
    expect(roleStates(control)).toEqual([
      ["Chat", true, true],
      ["Implementer", true, true],
      ["Reviewer", false, true],
      ["Fixer", false, true]
    ])
    expect(saved).toEqual([
      {
        project: PROJECT,
        scope: "global",
        path: ".claude/skills/tdd/SKILL.md",
        inclusion: { include: "always", roles: ["chat", "implementer"] }
      },
      {
        project: PROJECT,
        scope: "global",
        path: ".claude/skills/tdd/SKILL.md",
        inclusion: { include: "never", roles: ["chat", "implementer"] }
      }
    ])
  })

  it("puts a skill's switch back, saying why, when it can't be saved", async () => {
    renderLibrary({
      skillInclusion: async () => DEFAULTS,
      setSkillInclusion: async () => {
        throw new Error("local.yaml is not valid YAML")
      }
    })
    await openSkills()
    fireEvent.click(await screen.findByRole("button", { name: /grill-with-docs/ }))
    const control = await screen.findByRole("group", { name: "Inclusion" })

    fireEvent.click(within(control).getByRole("checkbox", { name: "Include in this project" }))

    expect((await within(control).findByRole("alert")).textContent).toBe("Inclusion not saved, put back: local.yaml is not valid YAML")
    expect(within(control).getByRole("checkbox", { name: "Include in this project" })).toHaveProperty("checked", true)
  })
})

describe("Library: editing in place (#73)", () => {
  const openBrief = async () => {
    fireEvent.click(await screen.findByRole("button", { name: /The brief/ }))
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }))
    return screen.findByRole("textbox", { name: "Edit docs/brief.md" })
  }

  it("Edit opens the document in the editor; Save writes it against the hash read, then has nothing to save", async () => {
    const saved: unknown[] = []
    renderLibrary({
      saveDocument: async (payload) => {
        saved.push(payload)
        return { ok: true, hash: "h-next" }
      }
    })

    const editor = await openBrief()
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    fireEvent.change(editor, { target: { value: "# The brief\n\nMine." } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() =>
      expect(saved).toEqual([
        { project: PROJECT, tab: "knowledge", scope: "project", path: "docs/brief.md", content: "# The brief\n\nMine.", hash: "h-brief" }
      ])
    )
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull())
    expect((screen.getByRole("textbox", { name: "Edit docs/brief.md" }) as HTMLTextAreaElement).value).toBe("# The brief\n\nMine.")
  })

  it("a refused Save shows theirs against mine; Overwrite saves against their hash", async () => {
    const hashes: string[] = []
    renderLibrary({
      saveDocument: async ({ hash }) => {
        hashes.push(hash)
        return hash === "h-brief" ? { ok: false, theirs: "# The brief\n\nTheirs.", hash: "h-theirs" } : { ok: true, hash: "h-mine" }
      }
    })

    fireEvent.change(await openBrief(), { target: { value: "# The brief\n\nMine." } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    const conflict = await screen.findByRole("region", { name: "docs/brief.md changed since you opened it" })
    const diff = within(conflict).getByRole("list", { name: "Theirs against yours" })
    expect(within(diff).getByText("Theirs.")).toBeTruthy()
    expect(within(diff).getByText("Mine.")).toBeTruthy()
    fireEvent.click(within(conflict).getByRole("button", { name: "Overwrite" }))

    await waitFor(() => expect(hashes).toEqual(["h-brief", "h-theirs"]))
    await waitFor(() => expect(screen.queryByRole("region", { name: /changed since you opened it/ })).toBeNull())
  })

  it("Load theirs replaces my text with theirs and writes nothing", async () => {
    let saves = 0
    renderLibrary({
      saveDocument: async () => {
        saves++
        return { ok: false, theirs: "# The brief\n\nTheirs.", hash: "h-theirs" }
      }
    })

    fireEvent.change(await openBrief(), { target: { value: "# The brief\n\nMine." } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    const conflict = await screen.findByRole("region", { name: "docs/brief.md changed since you opened it" })
    fireEvent.click(within(conflict).getByRole("button", { name: "Load theirs" }))

    await waitFor(() =>
      expect((screen.getByRole("textbox", { name: "Edit docs/brief.md" }) as HTMLTextAreaElement).value).toBe("# The brief\n\nTheirs.")
    )
    expect(screen.queryByRole("region", { name: /changed since you opened it/ })).toBeNull()
    expect(saves).toBe(1)
  })

  it("New asks scope, kind and name, creates it and opens it in Edit on its tab", async () => {
    const created: unknown[] = []
    renderLibrary({
      createDocument: async (payload) => {
        created.push(payload)
        return { tab: "rules", scope: "global", path: ".specwright/agent-rules/solid.md" }
      },
      ruleDocument: async ({ path }) => ({ content: "# SOLID\n", hash: `h-${path}` })
    })

    fireEvent.click(await screen.findByRole("button", { name: "New" }))
    const dialog = screen.getByRole("alertdialog", { name: "New document or rule" })
    fireEvent.click(within(dialog).getByRole("radio", { name: "Global" }))
    fireEvent.click(within(dialog).getByRole("radio", { name: "Rule" }))
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), { target: { value: "SOLID" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }))

    await waitFor(() => expect(created).toEqual([{ project: PROJECT, scope: "global", kind: "rule", name: "SOLID" }]))
    expect(await screen.findByRole("tab", { name: /^Rules/ })).toHaveProperty("ariaSelected", "true")
    const editor = (await screen.findByRole("textbox", { name: "Edit ~/.specwright/agent-rules/solid.md" })) as HTMLTextAreaElement
    expect(editor.value).toBe("# SOLID\n")
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })

  it("New says why it couldn't create, and keeps the dialog", async () => {
    renderLibrary({
      createDocument: async () => {
        throw new Error("docs/brief.md already exists.")
      }
    })

    fireEvent.click(await screen.findByRole("button", { name: "New" }))
    const dialog = screen.getByRole("alertdialog", { name: "New document or rule" })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), { target: { value: "brief" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }))

    expect(await within(dialog).findByText("Not created: docs/brief.md already exists.")).toBeTruthy()
  })

  it("Delete asks first; Cancel keeps the file, Delete removes a Claude-loaded rule", async () => {
    const deleted: unknown[] = []
    renderLibrary({
      deleteDocument: async (payload) => {
        deleted.push(payload)
        return undefined
      }
    })
    fireEvent.click(await screen.findByRole("tab", { name: /^Rules/ }))
    fireEvent.click(await screen.findByRole("button", { name: /^Specwright/ }))

    fireEvent.click(await screen.findByRole("button", { name: "Delete" }))
    const dialog = screen.getByRole("alertdialog", { name: "Delete CLAUDE.md?" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
    expect(deleted).toEqual([])

    fireEvent.click(screen.getByRole("button", { name: "Delete" }))
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Delete CLAUDE.md?" })).getByRole("button", { name: "Delete" }))

    await waitFor(() => expect(deleted).toEqual([{ project: PROJECT, tab: "rules", scope: "project", path: "CLAUDE.md" }]))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(screen.getByText("Select an item to preview it.")).toBeTruthy()
  })

  it("a change outside the app refreshes the list and Preview at once", async () => {
    let brief = "# The brief\n\nWhat Specwright is."
    let items = KNOWLEDGE.items
    const { bridge } = renderLibrary({
      knowledge: async () => ({ ...KNOWLEDGE, items }),
      knowledgeDocument: async () => ({ content: brief, hash: brief })
    })
    fireEvent.click(await screen.findByRole("button", { name: /The brief/ }))
    expect(await screen.findByText("What Specwright is.")).toBeTruthy()

    brief = "# The brief\n\nEdited by hand."
    items = [...items, { scope: "project", kind: "doc", path: "docs/new.md", title: "Pulled in" }]
    bridge.emit("libraryChanged", null)

    expect(await screen.findByText("Edited by hand.")).toBeTruthy()
    expect(await screen.findByRole("button", { name: /Pulled in/ })).toBeTruthy()
  })

  it("an editor with unsaved text shows “Changed outside” and keeps the text", async () => {
    let brief = "# The brief\n\nWhat Specwright is."
    const { bridge } = renderLibrary({ knowledgeDocument: async () => ({ content: brief, hash: brief }) })

    fireEvent.change(await openBrief(), { target: { value: "# The brief\n\nMine, unsaved." } })
    brief = "# The brief\n\nTheirs."
    bridge.emit("libraryChanged", null)

    expect(await screen.findByRole("status")).toHaveProperty("textContent", expect.stringMatching(/^Changed outside/))
    expect((screen.getByRole("textbox", { name: "Edit docs/brief.md" }) as HTMLTextAreaElement).value).toBe("# The brief\n\nMine, unsaved.")
  })

  it("offers no Edit or Delete on a skill or an engine default prompt", async () => {
    renderLibrary()
    fireEvent.click(await screen.findByRole("tab", { name: /^Skills/ }))
    fireEvent.click(await screen.findByRole("button", { name: /grill-with-docs/ }))
    expect(await screen.findByText("The skill's text.")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull()
    expect(screen.queryByRole("button", { name: "New" })).toBeNull()

    fireEvent.click(screen.getByRole("tab", { name: /^Rules/ }))
    fireEvent.click(await screen.findByRole("button", { name: /^Implementer/ }))
    expect(await screen.findByText("The rule's text.")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull()
  })

  it("“Elaborate with /grill-with-docs” on an ADR opens a new session with the ADR as a chip and the command typed, not sent", async () => {
    const sent: unknown[] = []
    const session = { id: "s-adr", project: PROJECT, title: "", permissionMode: "default", created: "t", updated: "t" } as const
    const { bridge, client } = renderLibrary({
      chatCreate: async () => session,
      chatSession: async () => ({ session, status: { working: false, queued: [] }, events: [] }),
      chatSessions: async () => [],
      chatSend: async (p) => {
        sent.push(p)
        return undefined
      }
    })
    fireEvent.click(await screen.findByRole("button", { name: /Knowledge by injection/ }))

    fireEvent.click(await screen.findByRole("button", { name: "Elaborate with /grill-with-docs" }))

    await waitFor(() => expect(useUiStore.getState().activeTab).toEqual({ kind: "session", ref: "s-adr" }))
    // The window then shows the new session: its composer holds the chip and the typed command.
    cleanup()
    render(
      <BridgeProvider bridge={bridge}>
        <ProjectData project={PROJECT} client={client}>
          <Chat />
        </ProjectData>
      </BridgeProvider>
    )
    const chips = await screen.findByRole("list", { name: "Attached" })
    expect(within(chips).getByText("docs/adr/0008-knowledge-by-injection.md")).toBeTruthy()
    const box = (await screen.findByRole("textbox", { name: "Message" })) as HTMLTextAreaElement
    await waitFor(() => expect(box.value).toBe("/grill-with-docs "))
    expect(sent).toEqual([])
  })

  it("offers Elaborate only on an ADR", async () => {
    renderLibrary()
    fireEvent.click(await screen.findByRole("button", { name: /The brief/ }))
    expect(await screen.findByText("What Specwright is.")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Elaborate with /grill-with-docs" })).toBeNull()
  })
})

describe("Library: customizing build prompts (#74)", () => {
  const openRules = async () => fireEvent.click(await screen.findByRole("tab", { name: /^Rules/ }))

  it("Customize on a default prompt copies it into the project and opens the copy in Edit", async () => {
    const customized: unknown[] = []
    let rules = RULES
    renderLibrary({
      rules: async () => rules,
      customizePrompt: async (payload) => {
        customized.push(payload)
        rules = RULES.map((r) =>
          r.group === "build" && r.prompt === "implementer"
            ? { ...r, state: "customized", scope: "project", path: ".specwright/prompts/implementer.md" }
            : r
        )
        return { tab: "rules", scope: "project", path: ".specwright/prompts/implementer.md" }
      },
      ruleDocument: async ({ scope, path }) => ({ content: `${scope}:${path}\n`, hash: `h-${path}` })
    })
    await openRules()
    fireEvent.click(await screen.findByRole("button", { name: /^Implementer/ }))

    fireEvent.click(await screen.findByRole("button", { name: "Customize" }))

    await waitFor(() => expect(customized).toEqual([{ project: PROJECT, prompt: "implementer" }]))
    const editor = (await screen.findByRole("textbox", { name: "Edit .specwright/prompts/implementer.md" })) as HTMLTextAreaElement
    expect(editor.value).toBe("project:.specwright/prompts/implementer.md\n")
    expect(rows(screen.getByRole("region", { name: "Build prompts" }))).toContain("ImplementerCustomized.specwright/prompts/implementer.md")
  })

  it("says why a prompt couldn't be customized", async () => {
    renderLibrary({
      customizePrompt: async () => {
        throw new Error(".specwright/prompts/fixer.md already exists.")
      }
    })
    await openRules()
    fireEvent.click(await screen.findByRole("button", { name: /^Fixer/ }))
    fireEvent.click(await screen.findByRole("button", { name: "Customize" }))

    expect(await screen.findByText("Not customized: .specwright/prompts/fixer.md already exists.")).toBeTruthy()
  })

  it("offers Customize only on a default prompt, Compare and Revert only on a customized one", async () => {
    renderLibrary()
    await openRules()
    fireEvent.click(await screen.findByRole("button", { name: /^Fixer/ }))
    expect(await screen.findByRole("button", { name: "Customize" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Compare with default" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: /^Reviewer/ }))
    expect(await screen.findByRole("button", { name: "Compare with default" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Revert to default" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Customize" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull()
  })

  it("Compare with default shows the default against the customized copy", async () => {
    const asked: unknown[] = []
    renderLibrary({
      compareWithDefault: async (payload) => {
        asked.push(payload)
        return { default: "Review.\nThe default's line.\n", customized: "Review.\nMy line.\n" }
      }
    })
    await openRules()
    fireEvent.click(await screen.findByRole("button", { name: /^Reviewer/ }))

    fireEvent.click(await screen.findByRole("button", { name: "Compare with default" }))

    const diff = await screen.findByRole("list", { name: "The default against yours" })
    expect(within(diff).getByText("The default's line.")).toBeTruthy()
    expect(within(diff).getByText("My line.")).toBeTruthy()
    expect(asked).toEqual([{ project: PROJECT, prompt: "reviewer" }])
  })

  it("Revert to default asks first; Cancel keeps the copy, Revert deletes it and shows the default", async () => {
    const reverted: unknown[] = []
    let rules = RULES
    renderLibrary({
      rules: async () => rules,
      revertPrompt: async (payload) => {
        reverted.push(payload)
        rules = RULES.map((r) =>
          r.group === "build" && r.prompt === "reviewer" ? { ...r, state: "default", scope: "engine", path: "reviewer.md" } : r
        )
        return undefined
      }
    })
    await openRules()
    fireEvent.click(await screen.findByRole("button", { name: /^Reviewer/ }))

    fireEvent.click(await screen.findByRole("button", { name: "Revert to default" }))
    const dialog = screen.getByRole("alertdialog", { name: "Revert Reviewer to the default?" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
    expect(reverted).toEqual([])

    fireEvent.click(screen.getByRole("button", { name: "Revert to default" }))
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Revert" }))

    await waitFor(() => expect(reverted).toEqual([{ project: PROJECT, prompt: "reviewer" }]))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(await screen.findByRole("button", { name: "Customize" })).toBeTruthy()
    expect(rows(screen.getByRole("region", { name: "Build prompts" }))).toContain("ReviewerDefault (engine)")
  })

  it("says the default changed since you customized, with Compare", async () => {
    renderLibrary({
      rules: async () => RULES.map((r) => (r.group === "build" && r.prompt === "reviewer" ? { ...r, defaultChanged: true } : r)),
      compareWithDefault: async () => ({ default: "The new default.\n", customized: "Mine.\n" })
    })
    await openRules()
    fireEvent.click(await screen.findByRole("button", { name: /^Reviewer/ }))

    const notice = await screen.findByRole("note", { name: "The default changed since you customized" })
    fireEvent.click(within(notice).getByRole("button", { name: "Compare" }))

    expect(within(await screen.findByRole("list", { name: "The default against yours" })).getByText("The new default.")).toBeTruthy()
  })

  it("shows no notice when the default is the one customized", async () => {
    renderLibrary()
    await openRules()
    fireEvent.click(await screen.findByRole("button", { name: /^Reviewer/ }))

    expect(await screen.findByRole("button", { name: "Compare with default" })).toBeTruthy()
    expect(screen.queryByRole("note", { name: "The default changed since you customized" })).toBeNull()
  })
})

describe("Library: roles map (#79)", () => {
  it("offers “Add to CLAUDE.md” on the Rules tab, adds the import only on the click, then hides it", async () => {
    let imported = false
    const added: string[] = []
    renderLibrary({
      rolesMap: async () => ({ drifted: false, imported }),
      addRolesImport: async (project) => {
        added.push(project)
        imported = true
        return undefined
      }
    })
    fireEvent.click(await screen.findByRole("tab", { name: "Rules 9" }))

    const add = await screen.findByRole("button", { name: "Add to CLAUDE.md" })
    expect(screen.getByText("CLAUDE.md doesn’t import .specwright/roles.md, the map of what each build role reads.")).toBeTruthy()
    expect(added).toEqual([])
    fireEvent.click(add)

    await waitFor(() => expect(screen.queryByRole("button", { name: "Add to CLAUDE.md" })).toBeNull())
    expect(added).toEqual([PROJECT])
  })

  it("hides “Add to CLAUDE.md” when CLAUDE.md already imports the map", async () => {
    renderLibrary({ rolesMap: async () => ({ drifted: false, imported: true }) })
    fireEvent.click(await screen.findByRole("tab", { name: "Rules 9" }))

    await screen.findByRole("region", { name: "Agent rules" })
    expect(screen.queryByRole("button", { name: "Add to CLAUDE.md" })).toBeNull()
  })
})

describe("the Welcome window's Library (#80)", () => {
  const GLOBAL_KNOWLEDGE: KnowledgeList = { items: KNOWLEDGE.items.filter((i) => i.scope === "global"), looked: LOOKED }
  const renderWelcomeLibrary = () => {
    const asked: unknown[] = []
    const set: unknown[] = []
    const saved: unknown[] = []
    let billing = "# billing.md\n\nInvoices are monthly."
    const bridge = createFakeBridge({
      knowledge: async (project) => {
        asked.push(project)
        return GLOBAL_KNOWLEDGE
      },
      rules: async () => RULES.filter((r) => r.scope === "global"),
      skills: async () => SKILLS.filter((s) => s.scope !== "project"),
      inclusion: async () => ({
        items: [{ tab: "knowledge", scope: "global", path: "billing.md", inclusion: { include: "mentioned", roles: ["chat"] } }],
        estimate: INCLUSION.estimate
      }),
      knowledgeDocument: async ({ project }) => {
        asked.push(project)
        return { content: billing, hash: "h" }
      },
      saveDocument: async (payload) => {
        saved.push(payload)
        return { ok: true, hash: "h-next" }
      },
      setInclusion: async (change) => {
        set.push(change)
        return undefined
      }
    })
    render(
      <BridgeProvider bridge={bridge}>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <WelcomeLibrary />
        </QueryClientProvider>
      </BridgeProvider>
    )
    return { asked, set, saved, bridge, changeOutside: (text: string) => (billing = text) }
  }

  it("shows only the global groups: no Project group, no build prompts, no project skills", async () => {
    const { asked } = renderWelcomeLibrary()

    expect(titles(await screen.findByRole("region", { name: "Global" }))).toEqual(["Billing domain"])
    expect(screen.queryByRole("region", { name: "Project" })).toBeNull()
    expect(screen.queryByRole("button", { name: "New" })).toBeNull()
    expect(asked).toEqual([null])

    fireEvent.click(screen.getByRole("tab", { name: "Rules 2" }))
    expect(titles(await screen.findByRole("region", { name: "Agent rules" }))).toEqual(["SOLID"])
    expect(screen.queryByRole("region", { name: "Build prompts" })).toBeNull()

    fireEvent.click(screen.getByRole("tab", { name: "Skills 2" }))
    expect(await screen.findByRole("region", { name: "Global" })).toBeTruthy()
    expect(screen.queryByRole("region", { name: "Project" })).toBeNull()
  })

  it("previews a global document and sets its inclusion for sessions without a project", async () => {
    const { asked, set } = renderWelcomeLibrary()

    fireEvent.click(await screen.findByRole("button", { name: /Billing domain/ }))
    expect(await screen.findByText("Invoices are monthly.")).toBeTruthy()
    fireEvent.click(await screen.findByRole("radio", { name: "Always" }))

    await waitFor(() =>
      expect(set).toEqual([
        { project: null, tab: "knowledge", scope: "global", path: "billing.md", inclusion: { include: "always", roles: ["chat"] } }
      ])
    )
    expect(asked.every((p) => p === null)).toBe(true)
  })

  it("edits a global document in place, with no project, and reads it again when it changes outside", async () => {
    const { saved, bridge, changeOutside } = renderWelcomeLibrary()

    fireEvent.click(await screen.findByRole("button", { name: /Billing domain/ }))
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }))
    const editor = await screen.findByRole("textbox", { name: "Edit ~/.specwright/knowledge/billing.md" })
    fireEvent.change(editor, { target: { value: "# Billing\n\nMine." } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() =>
      expect(saved).toEqual([
        { project: null, tab: "knowledge", scope: "global", path: "billing.md", content: "# Billing\n\nMine.", hash: "h" }
      ])
    )
    fireEvent.click(await screen.findByRole("button", { name: "Preview" }))

    changeOutside("# billing.md\n\nChanged on disk.")
    bridge.emit("libraryChanged", null)
    expect(await screen.findByText("Changed on disk.")).toBeTruthy()
  })
})
