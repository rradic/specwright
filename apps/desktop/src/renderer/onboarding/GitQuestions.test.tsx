import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { OnboardingView, Question, RepoScan } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge } from "../bridge/fakeBridge"
import { Onboarding } from "./Onboarding"

const scan: RepoScan = {
  root: "/work/shop",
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
}

const gitQuestion: Question = { id: "git", options: [{ value: "init" }], recommended: "init", reason: { kind: "noGit" } }
const base: Question = { id: "base", options: [{ value: "main" }, { value: "trunk" }], recommended: "main", reason: { kind: "noBranch" } }

/** A folder the fake engine scans again on every read: no repository until `initializeGit`, then no identity until `setGitIdentity`. */
function renderOnboarding(state: { git: boolean; identity: { name?: string; email?: string } }) {
  const calls: unknown[] = []
  const bridge = createFakeBridge({
    onboarding: async ({ answers }): Promise<OnboardingView> => {
      const identityMissing = state.identity.name === undefined || state.identity.email === undefined
      const identity: Question = {
        id: "identity",
        options: [{ value: "repo" }],
        recommended: "repo",
        reason: { kind: "identity", ...state.identity }
      }
      const questions = [
        ...(state.git ? [] : [gitQuestion]),
        ...(state.git && identityMissing ? [identity] : []),
        { ...base, ...(answers.base === undefined ? {} : { answer: answers.base }) }
      ]
      return { scan: { ...scan, git: state.git, identity: state.identity }, questions, yaml: [] }
    },
    initializeGit: async (request) => {
      calls.push({ initializeGit: request })
      state.git = true
      return undefined
    },
    setGitIdentity: async (request) => {
      calls.push({ setGitIdentity: request })
      if (request.email === "ada@locked.example") throw new Error("could not lock config file")
      state.identity = { name: request.name, email: request.email }
      return undefined
    }
  })
  render(
    <BridgeProvider bridge={bridge}>
      <Onboarding project="/work/shop" onCreated={() => {}} />
    </BridgeProvider>
  )
  return calls
}

const questionsLeft = () => screen.getByText(/questions? left/).textContent

describe("Onboarding's git prerequisites", () => {
  it("offers to initialize git in a folder that is no repository, on the base the form recommends", async () => {
    const calls = renderOnboarding({ git: false, identity: { name: "Ada", email: "ada@example.com" } })

    const git = await screen.findByRole("group", { name: "Git repository" })
    expect(within(git).getByText(/not a git repository/)).toBeTruthy()
    expect(questionsLeft()).toBe("2 questions left")

    fireEvent.click(within(git).getByRole("button", { name: "Initialize git" }))

    await waitFor(() => expect(screen.queryByRole("group", { name: "Git repository" })).toBeNull())
    expect(calls).toEqual([{ initializeGit: { project: "/work/shop", base: "main" } }])
    expect(questionsLeft()).toBe("1 question left")
  })

  it("initializes git on the base branch chosen above the default", async () => {
    const calls = renderOnboarding({ git: false, identity: { name: "Ada", email: "ada@example.com" } })
    fireEvent.click(await screen.findByRole("button", { name: /trunk/ }))
    await waitFor(() => expect(screen.getByRole("button", { name: /trunk/ }).getAttribute("aria-pressed")).toBe("true"))

    fireEvent.click(screen.getByRole("button", { name: "Initialize git" }))

    await waitFor(() => expect(calls).toEqual([{ initializeGit: { project: "/work/shop", base: "trunk" } }]))
  })

  it("shows fields for the git identity, prefilled with what is set, and saves them to the repository", async () => {
    const calls = renderOnboarding({ git: true, identity: { name: "Ada" } })

    const identity = await screen.findByRole("group", { name: "Git identity for this repository" })
    expect((within(identity).getByLabelText("Name") as HTMLInputElement).value).toBe("Ada")
    const save = within(identity).getByRole("button", { name: "Save identity" }) as HTMLButtonElement
    expect(save.disabled).toBe(true)

    fireEvent.change(within(identity).getByLabelText("Email"), { target: { value: "ada@example.com" } })
    fireEvent.click(save)

    await waitFor(() => expect(screen.queryByRole("group", { name: "Git identity for this repository" })).toBeNull())
    expect(calls).toEqual([{ setGitIdentity: { project: "/work/shop", name: "Ada", email: "ada@example.com" } }])
  })

  it("keeps the fields and says why when the identity could not be saved", async () => {
    renderOnboarding({ git: true, identity: {} })

    const identity = await screen.findByRole("group", { name: "Git identity for this repository" })
    fireEvent.change(within(identity).getByLabelText("Name"), { target: { value: "Ada" } })
    fireEvent.change(within(identity).getByLabelText("Email"), { target: { value: "ada@locked.example" } })
    fireEvent.click(within(identity).getByRole("button", { name: "Save identity" }))

    expect((await within(identity).findByRole("alert")).textContent).toContain("could not lock config file")
    expect((within(identity).getByLabelText("Email") as HTMLInputElement).value).toBe("ada@locked.example")
  })
})
