import { QueryClient } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { OnboardingAnswers, ProjectSource, Question, RepoScan } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { ProjectData } from "../data/ProjectData"
import { initialUiState, useUiStore } from "../ui/store"
import { ProjectWindow } from "./ProjectWindow"

function renderWindow(initial: ProjectSource, overrides: FakeBridgeImpl = {}) {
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
    },
    ...overrides
  })
  render(
    <BridgeProvider bridge={bridge}>
      <ProjectData project="/work/shop" client={new QueryClient()}>
        <ProjectWindow project="/work/shop" screens={[]} />
      </ProjectData>
    </BridgeProvider>
  )
}

describe("ProjectWindow", () => {
  it("after onboarding, moves the session waiting for this project, asking about each clashing file (#63)", async () => {
    useUiStore.setState(initialUiState)
    const moved: unknown[] = []
    let pending: string | null = "s-1"
    renderWindow("unset", {
      chatPendingMove: async () => pending,
      chatMoveClashes: async () => ["README.md", "idea.md"],
      chatSession: async () => ({
        session: { id: "s-1", project: null, title: "An idea", permissionMode: "default", created: "t", updated: "t" },
        status: { working: false, queued: [] },
        events: []
      }),
      chatMove: async (payload) => {
        moved.push(payload)
        pending = null
        return { id: "s-1", project: "/work/shop", title: "An idea", permissionMode: "default", created: "t", updated: "t" }
      },
      saveTabs: async () => undefined
    })
    // Onboarding comes first; the move waits for the project to exist.
    fireEvent.click(await screen.findByRole("button", { name: "Skip, use defaults" }))
    await waitFor(() => expect((screen.getByRole("button", { name: "Create project" }) as HTMLButtonElement).disabled).toBe(false))
    expect(screen.queryByRole("region", { name: "Move a session into this project" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Create project" }))

    const move = await screen.findByRole("region", { name: "Move a session into this project" })
    expect(await within(move).findByText(/“An idea” moves here with its history/)).toBeTruthy()
    const readme = await within(move).findByRole("group", { name: "README.md" })
    expect((within(readme).getByRole("radio", { name: "Keep the project's" }) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(within(readme).getByRole("radio", { name: "Use the session's" }))
    fireEvent.click(within(move).getByRole("button", { name: "Move session" }))

    await waitFor(() => expect(screen.queryByRole("region", { name: "Move a session into this project" })).toBeNull())
    expect(moved).toEqual([{ session: "s-1", folder: "/work/shop", replace: ["README.md"] }])
    expect(useUiStore.getState().activeTab).toEqual({ kind: "session", ref: "s-1" })
  })

  it("in a project window already open, shows the waiting move when the window is focused again (#63)", async () => {
    useUiStore.setState(initialUiState)
    let pending: string | null = null
    renderWindow("github", {
      chatPendingMove: async () => pending,
      chatMoveClashes: async () => [],
      chatSession: async () => ({
        session: { id: "s-1", project: null, title: "An idea", permissionMode: "default", created: "t", updated: "t" },
        status: { working: false, queued: [] },
        events: []
      })
    })
    expect(await screen.findByRole("button", { name: /Project shop/ })).toBeTruthy()
    expect(screen.queryByRole("region", { name: "Move a session into this project" })).toBeNull()

    pending = "s-1"
    act(() => {
      window.dispatchEvent(new Event("focus"))
    })
    expect(await screen.findByRole("region", { name: "Move a session into this project" })).toBeTruthy()
  })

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
      <ProjectData project="/work/shop" client={new QueryClient()}>
        <ProjectWindow project="/work/shop" screens={[]} />
      </ProjectData>
    </BridgeProvider>
  )
  const capture = () =>
    act(() => {
      claude = true
      bridge.emit("claudeCaptured", { ok: true, summary: { kind: "claude", label: "oauthToken", lastFour: "abcd" } })
    })
  return { applied, capture }
}
