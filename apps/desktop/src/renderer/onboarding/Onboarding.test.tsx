import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { OnboardingAnswers, OnboardingView, Question, QuestionAnswers, RepoScan } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge } from "../bridge/fakeBridge"
import { Onboarding } from "./Onboarding"

const scan: RepoScan = {
  root: "/work/shop",
  git: true,
  hasCommits: true,
  identity: { name: "Ada", email: "ada@example.com" },
  remotes: [],
  currentBranch: "trunk",
  stack: ["Node.js", "pnpm"],
  claudeMd: true,
  skills: ["grill", "tdd"],
  glossary: "GLOSSARY.md",
  config: false,
  gh: true,
  claude: false
}

/** The engine's plan for a repo with no GitHub remote, as the fake bridge serves it. */
const plan: (Omit<Question, "answer" | "id"> & { id: keyof QuestionAnswers })[] = [
  {
    id: "source",
    options: [{ value: "local" }, { value: "github", disabled: { kind: "noGithubRemote" } }],
    recommended: "local",
    reason: { kind: "noGithubRemote" }
  },
  {
    id: "pr",
    options: [{ value: "github", disabled: { kind: "noGithubRemote" } }, { value: "none" }],
    recommended: "none",
    reason: { kind: "noGithubRemote" }
  },
  { id: "base", options: [{ value: "trunk" }], recommended: "trunk", reason: { kind: "currentBranch", branch: "trunk" } },
  { id: "adr", options: [{ value: "docs/adr/" }], recommended: "docs/adr/", reason: { kind: "createdLater" } },
  { id: "glossary", options: [{ value: "GLOSSARY.md" }], recommended: "GLOSSARY.md", reason: { kind: "found", path: "GLOSSARY.md" } }
]

function view(answers: OnboardingAnswers): OnboardingView {
  const value = (id: keyof QuestionAnswers) => ({ text: answers[id] ?? "", undecided: answers[id] === undefined })
  const line = (prefix: string, id: keyof QuestionAnswers) => ({ ...value(id), text: `${prefix}${value(id).text}` })
  return {
    scan,
    questions: plan.map((q) => (answers[q.id] === undefined ? q : { ...q, answer: answers[q.id] })),
    yaml: [line("source: ", "source"), line("pr: ", "pr"), line("base: ", "base"), line("  adr: ", "adr"), line("  glossary: ", "glossary")]
  }
}

function renderOnboarding() {
  const applied: OnboardingAnswers[] = []
  let created = 0
  const bridge = createFakeBridge({
    onboarding: async ({ answers }) => view(answers),
    applyOnboarding: async ({ answers }) => {
      applied.push(answers)
      return undefined
    }
  })
  render(
    <BridgeProvider bridge={bridge}>
      <Onboarding project="/work/shop" onCreated={() => created++} />
    </BridgeProvider>
  )
  return { applied, created: () => created }
}

const createButton = () => screen.getByRole("button", { name: /Create project/ }) as HTMLButtonElement
const yaml = () => screen.getByRole("region", { name: "project.yaml" })
const card = (question: string, option: RegExp) =>
  within(screen.getByRole("group", { name: question })).getByRole("button", { name: option })

describe("Onboarding", () => {
  it("marks each recommendation with its reason and disables GitHub PRs without a GitHub remote", async () => {
    renderOnboarding()

    const pr = await screen.findByRole("group", { name: "Where do lanes go when a run ends?" })
    const github = within(pr).getByRole("button", { name: /GitHub pull request/ }) as HTMLButtonElement
    expect(github.disabled).toBe(true)
    expect(github.textContent).toContain("No GitHub remote")
    expect(within(pr).getByRole("button", { name: /No pull request/ }).textContent).toContain("Recommended")
    const base = screen.getByRole("group", { name: "Which branch do lanes start from?" })
    expect(base.textContent).toContain("The current branch; the repo has no origin/HEAD")
  })

  it("shows what the scan found in the repo", async () => {
    renderOnboarding()

    const found = await screen.findByRole("region", { name: "Found in the repo" })
    expect(found.textContent).toContain("CLAUDE.md")
    expect(found.textContent).toContain("2 skills: grill, tdd")
    expect(found.textContent).toContain("On branch trunk, no remote")
    expect(found.textContent).toContain("Node.js, pnpm")
  })

  it("updates the live project.yaml as each card is clicked, and enables Create project only after the last answer", async () => {
    const { applied, created } = renderOnboarding()

    await screen.findByText("5 questions left")
    expect(createButton().disabled).toBe(true)
    expect(within(yaml()).getAllByText("undecided")).toHaveLength(5)

    fireEvent.click(card("Where do specs and tickets live?", /Local/))
    await waitFor(() => expect(yaml().textContent).toContain("source: local"))
    expect(screen.getByText("4 questions left")).toBeTruthy()

    fireEvent.click(card("Where do lanes go when a run ends?", /No pull request/))
    await screen.findByText("3 questions left")
    fireEvent.click(card("Which branch do lanes start from?", /trunk/))
    await screen.findByText("2 questions left")
    fireEvent.click(card("Where do ADRs live?", /docs\/adr\//))
    await screen.findByText("1 question left")
    expect(createButton().disabled).toBe(true)
    fireEvent.click(card("Where does the glossary live?", /GLOSSARY\.md/))

    await waitFor(() => expect(createButton().disabled).toBe(false))
    expect(within(yaml()).queryAllByText("undecided")).toHaveLength(0)
    expect(yaml().textContent).toContain("  glossary: GLOSSARY.md")

    fireEvent.click(createButton())
    await waitFor(() => expect(created()).toBe(1))
    expect(applied).toEqual([{ source: "local", pr: "none", base: "trunk", adr: "docs/adr/", glossary: "GLOSSARY.md" }])
  })

  it("answers the remaining questions with their defaults on Skip, use defaults", async () => {
    renderOnboarding()

    await screen.findByText("5 questions left")
    fireEvent.click(card("Which branch do lanes start from?", /trunk/))
    await screen.findByText("4 questions left")
    fireEvent.click(screen.getByRole("button", { name: "Skip, use defaults" }))

    await waitFor(() => expect(createButton().disabled).toBe(false))
    expect(yaml().textContent).toContain("source: local")
    expect(yaml().textContent).toContain("pr: none")
    expect(yaml().textContent).toContain("  adr: docs/adr/")
  })

  it("has one filled button: Create project", async () => {
    renderOnboarding()

    await screen.findByText("5 questions left")
    const filled = screen.getAllByRole("button").filter((b) => b.dataset.variant === "primary")
    expect(filled).toEqual([createButton()])
  })
})
