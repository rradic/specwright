import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { OnboardingAnswers, ProjectSource, Question, RepoScan } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge } from "../bridge/fakeBridge"
import { ProjectWindow } from "./ProjectWindow"

function renderWindow(initial: ProjectSource) {
  let source = initial
  const bridge = createFakeBridge({
    projectInfo: async (path) => ({ path, name: "shop", source }),
    onboarding: async ({ answers }) => ({
      scan: {
        root: "/work/shop",
        git: true,
        hasCommits: true,
        identity: {},
        remotes: [],
        stack: [],
        claudeMd: false,
        skills: [],
        config: false,
        gh: false,
        claude: false
      },
      questions: [
        {
          id: "base",
          options: [{ value: "main" }],
          recommended: "main",
          reason: { kind: "noBranch" },
          ...(answers.base === undefined ? {} : { answer: answers.base })
        }
      ],
      yaml: [{ text: `base: ${answers.base ?? ""}`, undecided: answers.base === undefined }]
    }),
    applyOnboarding: async () => {
      source = "local"
      return undefined
    }
  })
  render(
    <BridgeProvider bridge={bridge}>
      <QueryClientProvider client={new QueryClient()}>
        <ProjectWindow project="/work/shop" screens={[]} />
      </QueryClientProvider>
    </BridgeProvider>
  )
}

describe("ProjectWindow", () => {
  it("starts onboarding for a folder without a project.yaml, and leaves it once the project is created", async () => {
    renderWindow("unset")

    fireEvent.click(await screen.findByRole("button", { name: "Skip, use defaults" }))
    await waitFor(() => expect((screen.getByRole("button", { name: "Create project" }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole("button", { name: "Create project" }))

    await waitFor(() => expect(screen.queryByRole("region", { name: "project.yaml" })).toBeNull())
    expect(await screen.findByRole("button", { name: /Project shop/ })).toBeTruthy()
  })

  it("opens a configured project directly", async () => {
    renderWindow("github")

    expect(await screen.findByRole("button", { name: /Project shop/ })).toBeTruthy()
    expect(screen.queryByRole("region", { name: "project.yaml" })).toBeNull()
  })

  it("on a colleague's config, shows Setup incomplete, which opens onboarding with only what this machine lacks and leaves the config as it is", async () => {
    renderConfigured()

    const banner = await screen.findByRole("alert", { name: "Setup incomplete" })
    expect(banner.textContent).toContain("This machine still lacks 1 thing")
    fireEvent.click(within(banner).getByRole("button", { name: "Finish setup" }))

    expect(await screen.findByRole("heading", { name: "Finish setting up shop" })).toBeTruthy()
    expect(screen.getByRole("group", { name: "Claude for builds" })).toBeTruthy()
    expect(screen.queryByRole("group", { name: "Where do specs and tickets live?" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Skip, use defaults" })).toBeNull()
    expect((screen.getByRole("button", { name: "Finish setup" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("lets the shortened onboarding be left for the project's screens, the banner staying", async () => {
    renderConfigured()

    fireEvent.click(within(await screen.findByRole("alert", { name: "Setup incomplete" })).getByRole("button", { name: "Finish setup" }))
    await screen.findByRole("heading", { name: "Finish setting up shop" })
    fireEvent.click(screen.getByRole("button", { name: "Back to project" }))

    expect(screen.queryByRole("heading", { name: "Finish setting up shop" })).toBeNull()
    expect(await screen.findByRole("alert", { name: "Setup incomplete" })).toBeTruthy()
  })

  it("leaves the shortened onboarding once the machine's question is answered, with no change to the config, and drops the banner", async () => {
    const { applied, capture } = renderConfigured()

    fireEvent.click(within(await screen.findByRole("alert", { name: "Setup incomplete" })).getByRole("button", { name: "Finish setup" }))
    await screen.findByRole("heading", { name: "Finish setting up shop" })
    capture()
    // A question answered during the session stays on screen, answered.
    expect(await within(screen.getByRole("group", { name: "Claude for builds" })).findByText("Connected with an OAuth token")).toBeTruthy()
    await waitFor(() => expect((screen.getByRole("button", { name: "Finish setup" }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole("button", { name: "Finish setup" }))

    await waitFor(() => expect(screen.queryByRole("heading", { name: "Finish setting up shop" })).toBeNull())
    expect(applied).toEqual([{}])
    await waitFor(() => expect(screen.queryByRole("alert", { name: "Setup incomplete" })).toBeNull())
  })

  it("shows no banner when this machine has everything the config needs", async () => {
    renderConfigured(true)

    expect(await screen.findByRole("button", { name: /Project shop/ })).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole("alert", { name: "Setup incomplete" })).toBeNull())
  })
})

/** A configured local project, every project.yaml question settled, on a machine without a Claude credential unless `connected`. */
function renderConfigured(connected = false) {
  let claude = connected
  const applied: OnboardingAnswers[] = []
  const scan: RepoScan = {
    root: "/work/shop",
    git: true,
    hasCommits: true,
    identity: { name: "Ada", email: "ada@example.com" },
    remotes: [],
    stack: [],
    claudeMd: false,
    skills: [],
    config: true,
    gh: false,
    claude: true
  }
  const settled = (id: "source" | "pr" | "base", value: string): Question => ({
    id,
    options: [{ value }],
    recommended: value,
    reason: { kind: "noBranch" },
    answer: value
  })
  const claudeQuestion: Question = {
    id: "claude",
    options: [{ value: "oauthToken" }, { value: "apiKey" }],
    recommended: "oauthToken",
    reason: { kind: "subscription" }
  }
  const bridge = createFakeBridge({
    projectInfo: async (path) => ({ path, name: "shop", source: "local" }),
    onboarding: async () => ({
      scan,
      questions: [
        settled("source", "local"),
        settled("pr", "none"),
        settled("base", "main"),
        claude ? { ...claudeQuestion, answer: "oauthToken" } : claudeQuestion
      ],
      yaml: [{ text: "source: local", undecided: false }]
    }),
    credentials: async () => (claude ? [{ kind: "claude", label: "oauthToken", lastFour: "abcd" }] : []),
    applyOnboarding: async ({ answers }) => {
      applied.push(answers)
      return undefined
    }
  })
  render(
    <BridgeProvider bridge={bridge}>
      <QueryClientProvider client={new QueryClient()}>
        <ProjectWindow project="/work/shop" screens={[]} />
      </QueryClientProvider>
    </BridgeProvider>
  )
  const capture = () =>
    act(() => {
      claude = true
      bridge.emit("claudeCaptured", { ok: true, summary: { kind: "claude", label: "oauthToken", lastFour: "abcd" } })
    })
  return { applied, capture }
}
