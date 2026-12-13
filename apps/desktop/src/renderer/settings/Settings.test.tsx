import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, expectTypeOf, it } from "vitest"
import type { CredentialSummary, OnboardingView, Question, SaveCredentialResult } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridge } from "../bridge/fakeBridge"
import { ProjectWindow } from "../projects/ProjectWindow"
import type { ScreenDefinition } from "../screens/registry"

const overview: ScreenDefinition = { id: "overview", label: "screen.overview", icon: () => null, component: () => null }

/**
 * A machine with no Claude credential yet, opening a folder that is not set up: the fake keeps the
 * one secret main would seal, and answers onboarding's Claude question from it as the engine does.
 */
function renderProject(options: { removeFails?: boolean; refuseSave?: SaveCredentialResult } = {}) {
  let secret: string | undefined
  const summary = (s: string): CredentialSummary => ({
    kind: "claude",
    label: s.startsWith("sk-ant-api") ? "apiKey" : "oauthToken",
    lastFour: s.slice(-4)
  })
  const claude: Omit<Question, "answer"> = {
    id: "claude",
    options: [{ value: "oauthToken" }, { value: "apiKey" }],
    recommended: "oauthToken",
    reason: { kind: "subscription" }
  }
  const bridge = createFakeBridge({
    projectInfo: async (path) => ({ path, name: "shop", source: "unset" }),
    onboarding: async (): Promise<OnboardingView> => ({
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
      questions: [secret === undefined ? claude : { ...claude, answer: summary(secret).label }],
      yaml: []
    }),
    credentials: async () => (secret === undefined ? [] : [summary(secret)]),
    saveClaudeCredential: async (pasted) => {
      if (options.refuseSave) return options.refuseSave
      secret = pasted.trim()
      return { ok: true, summary: summary(secret) }
    },
    removeCredential: async () => {
      if (options.removeFails) throw new Error("The keychain is locked.")
      secret = undefined
      return undefined
    }
  })
  render(
    <BridgeProvider bridge={bridge}>
      <QueryClientProvider client={new QueryClient()}>
        <ProjectWindow project="/work/shop" screens={[overview]} />
      </QueryClientProvider>
    </BridgeProvider>
  )
}

const claudeQuestion = () => screen.findByRole("group", { name: "Claude for builds" })
const accounts = () => screen.findByRole("region", { name: "Accounts" })
const claudeRow = async () => within(await accounts()).findByRole("group", { name: "Claude for builds" })

async function paste(where: HTMLElement, secret: string) {
  fireEvent.change(within(where).getByLabelText("Claude token or API key"), { target: { value: secret } })
  fireEvent.click(within(where).getByRole("button", { name: "Save credential" }))
}

describe("Settings → Accounts", () => {
  it("replaces and removes the Claude credential, and onboarding asks for it again", async () => {
    renderProject()

    await paste(await claudeQuestion(), "sk-ant-oat01-tokenWXYZ")
    expect(await within(await claudeQuestion()).findByText("Connected with an OAuth token")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Settings" }))
    const row = await claudeRow()
    expect(await within(row).findByText("OAuth token ····WXYZ")).toBeTruthy()

    fireEvent.click(within(row).getByRole("button", { name: "Replace" }))
    await paste(row, "sk-ant-api03-key1234")
    expect(await within(await claudeRow()).findByText("API key ····1234")).toBeTruthy()

    fireEvent.click(within(await claudeRow()).getByRole("button", { name: "Remove" }))
    expect(await within(await claudeRow()).findByText("Not connected")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Overview" }))
    expect(within(await claudeQuestion()).getByLabelText("Claude token or API key")).toBeTruthy()
    expect(screen.getByText("1 question left")).toBeTruthy()
  })

  it("words a refusal from the locale file and leaves the accounts as they were", async () => {
    renderProject({ refuseSave: { ok: false, refusal: "keychain" } })

    await paste(await claudeQuestion(), "sk-ant-oat01-tokenWXYZ")

    expect(await screen.findByText("The OS keychain is not available to store the credential.")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Settings" }))
    expect(await within(await claudeRow()).findByText("Not connected")).toBeTruthy()
  })

  it("answers an empty paste on submit, with the reason in view", async () => {
    renderProject()

    fireEvent.click(within(await claudeQuestion()).getByRole("button", { name: "Save credential" }))

    expect(await screen.findByText("Paste a token or key to save it.")).toBeTruthy()
  })

  it("shows GitHub as a placeholder until it can be connected", async () => {
    renderProject()
    await claudeQuestion()
    fireEvent.click(screen.getByRole("button", { name: "Settings" }))

    const github = within(await accounts()).getByRole("group", { name: "GitHub" })
    expect(within(github).getByText("Connecting a GitHub account comes in a later version.")).toBeTruthy()
  })

  it("puts a removed credential back with the reason when the removal fails", async () => {
    renderProject({ removeFails: true })
    await paste(await claudeQuestion(), "sk-ant-oat01-tokenWXYZ")
    await within(await claudeQuestion()).findByText("Connected with an OAuth token")
    fireEvent.click(screen.getByRole("button", { name: "Settings" }))
    await within(await claudeRow()).findByText("OAuth token ····WXYZ")

    fireEvent.click(within(await claudeRow()).getByRole("button", { name: "Remove" }))

    expect(await screen.findByText("The credential could not be removed: The keychain is locked.")).toBeTruthy()
    await waitFor(async () => expect(within(await claudeRow()).getByText("OAuth token ····WXYZ")).toBeTruthy())
  })

  it("never receives a decrypted secret: only kind, label and last four cross the bridge", () => {
    type Listed = Awaited<ReturnType<FakeBridge["credentials"]>>[number]
    type Saved = Awaited<ReturnType<FakeBridge["saveClaudeCredential"]>>
    expectTypeOf<keyof Listed>().toEqualTypeOf<"kind" | "label" | "lastFour">()
    expectTypeOf<Saved>().toEqualTypeOf<SaveCredentialResult>()
    expectTypeOf<Awaited<ReturnType<FakeBridge["removeCredential"]>>>().toEqualTypeOf<undefined>()
    expectTypeOf<Awaited<ReturnType<FakeBridge["start"]>>>().toEqualTypeOf<
      { readonly ok: true; readonly run: string } | { readonly ok: false; readonly reason: string }
    >()
  })
})
