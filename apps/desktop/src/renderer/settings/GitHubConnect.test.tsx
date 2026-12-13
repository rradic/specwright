import { QueryClient } from "@tanstack/react-query"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { beforeEach, describe, expect, it } from "vitest"
import type { ConnectGitHubResult, CredentialSummary, OnboardingView, Question } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridge } from "../bridge/fakeBridge"
import { ProjectData } from "../data/ProjectData"
import { ProjectWindow } from "../projects/ProjectWindow"
import type { ScreenDefinition } from "../screens/registry"
import { initialUiState, useUiStore } from "../ui/store"

const overview: ScreenDefinition = { id: "overview", label: "screen.overview", icon: () => null, component: () => null }

const octocat: CredentialSummary = { kind: "github", label: "octocat", lastFour: "ABCD", avatar: "https://avatars.example/octocat.png" }

/**
 * Main as the fake plays it: one GitHub account, a device flow whose every wait the test answers
 * by hand, and `gh` installed or not. A 401 marks the account and tells the window, as main does.
 */
function fakeMain(options: { setUp?: boolean; gh?: boolean; ghImport?: ConnectGitHubResult; account?: CredentialSummary } = {}) {
  let account = options.account
  let codes = 0
  const waits: ((result: ConnectGitHubResult) => void)[] = []
  const opened: string[] = []
  const github: Omit<Question, "answer"> = {
    id: "github",
    options: options.gh ? [{ value: "deviceFlow" }, { value: "gh" }] : [{ value: "deviceFlow" }],
    recommended: options.gh ? "gh" : "deviceFlow",
    reason: options.gh ? { kind: "ghInstalled" } : { kind: "deviceFlow" }
  }
  const bridge: FakeBridge = createFakeBridge({
    projectInfo: async (path) => ({ path, name: "shop", source: options.setUp ? "github" : "unset" }),
    onboarding: async (): Promise<OnboardingView> => ({
      scan: {
        root: "/work/shop",
        git: true,
        hasCommits: true,
        identity: {},
        remotes: [{ name: "origin", url: "git@github.com:acme/shop.git" }],
        github: "acme/shop",
        stack: [],
        claudeMd: false,
        skills: [],
        config: false,
        gh: options.gh === true,
        claude: false
      },
      questions: [account === undefined || account.reconnect ? github : { ...github, answer: account.label }],
      yaml: []
    }),
    credentials: async () => (account === undefined ? [] : [account]),
    githubGhAvailable: async () => options.gh === true,
    githubDeviceCode: async () => {
      codes++
      return { ok: true, code: { userCode: `WDJB-MJH${codes}`, verificationUri: "https://github.com/login/device", expiresIn: 900 } }
    },
    githubDeviceOpen: async () => {
      opened.push(`WDJB-MJH${codes}`)
      return undefined
    },
    githubDeviceWait: () =>
      new Promise((resolve) => {
        waits.push((result) => {
          if (result.ok) account = result.summary
          resolve(result)
        })
      }),
    githubDeviceCancel: async () => undefined,
    githubImportGh: async () => {
      const result = options.ghImport ?? { ok: true, summary: octocat }
      if (result.ok) account = result.summary
      return result
    },
    githubClientId: async () => ({ value: "Ov23shipped", custom: false }),
    removeCredential: async () => {
      account = undefined
      return undefined
    },
    overview: async () => ({ source: "github", base: "main", specs: [] }),
    refresh: async () => undefined,
    pausePolling: async () => undefined,
    resumePolling: async () => undefined,
    agents: async () => ({ claude: true }),
    recentProjects: async () => []
  })
  render(
    <BridgeProvider bridge={bridge}>
      <ProjectData project="/work/shop" client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ProjectWindow project="/work/shop" screens={[overview]} />
      </ProjectData>
    </BridgeProvider>
  )
  return {
    opened,
    /** GitHub answers the pending wait. */
    answer: (result: ConnectGitHubResult) => act(() => waits.shift()?.(result)),
    /** A GitHub call answered 401: main marks the account and tells every window. */
    unauthorized: () =>
      act(() => {
        if (account) account = { ...account, reconnect: true }
        bridge.emit("credentialsChanged", null)
      })
  }
}

const githubQuestion = () => screen.findByRole("group", { name: "GitHub account" })

beforeEach(() => {
  useUiStore.setState(initialUiState)
})

describe("connecting GitHub in onboarding (#42)", () => {
  it("walks the device flow: the code shown large, open github.com, waiting, a refusal with Try again, then connected", async () => {
    const main = fakeMain()
    const question = await githubQuestion()
    expect(within(question).getByText("Sign in on github.com with a one-time code; nothing to install.")).toBeTruthy()

    fireEvent.click(within(question).getByRole("button", { name: "Connect with GitHub" }))
    expect((await within(question).findByLabelText("Your code")).textContent).toBe("WDJB-MJH1")
    expect(within(question).getByText("Waiting for you to approve on github.com…")).toBeTruthy()
    fireEvent.click(within(question).getByRole("button", { name: "Copy code & open github.com" }))
    await within(question).findByLabelText("Your code")
    expect(main.opened).toEqual(["WDJB-MJH1"])

    main.answer({ ok: false, refusal: { kind: "denied" } })
    expect((await within(question).findByRole("alert")).textContent).toBe("GitHub was not connected: access was denied on github.com.")

    fireEvent.click(within(question).getByRole("button", { name: "Try again" }))
    expect((await within(question).findByLabelText("Your code")).textContent).toBe("WDJB-MJH2")
    main.answer({ ok: false, refusal: { kind: "expired" } })
    expect((await within(question).findByRole("alert")).textContent).toBe(
      "GitHub was not connected: the code expired before it was approved."
    )

    fireEvent.click(within(question).getByRole("button", { name: "Try again" }))
    await within(question).findByText("WDJB-MJH3")
    main.answer({ ok: true, summary: octocat })
    expect(await within(await githubQuestion()).findByText("Connected as octocat")).toBeTruthy()
  })

  it("offers the existing gh login only when gh is installed", async () => {
    fakeMain({ gh: false })
    const question = await githubQuestion()
    await within(question).findByRole("button", { name: "Connect with GitHub" })
    expect(within(question).queryByRole("button", { name: "Use existing gh login" })).toBeNull()
  })

  it("refuses a gh login without the repo scope, saying which scopes it has", async () => {
    fakeMain({ gh: true, ghImport: { ok: false, refusal: { kind: "missingScope", scopes: ["gist", "read:org"] } } })
    const question = await githubQuestion()
    expect(within(question).getByText("gh is installed: reuse its login, if it has the repo scope.")).toBeTruthy()

    fireEvent.click(await within(question).findByRole("button", { name: "Use existing gh login" }))
    expect((await within(question).findByRole("alert")).textContent).toBe(
      "GitHub was not connected: gh's token lacks the repo scope (it has: gist, read:org). Connect with GitHub instead."
    )
  })
})

describe("the GitHub account in the window (#42)", () => {
  it("shows the avatar in the top bar, opening Settings → Accounts with the login, Replace and Remove", async () => {
    fakeMain({ setUp: true, account: octocat })
    const avatar = await screen.findByRole("button", { name: "GitHub account octocat: open Settings → Accounts" })
    expect(avatar.querySelector("img")?.getAttribute("src")).toBe(octocat.avatar)

    fireEvent.click(avatar)
    const row = within(await screen.findByRole("region", { name: "Accounts" })).getByRole("group", { name: "GitHub" })
    expect(within(row).getByText("Signed in as octocat")).toBeTruthy()
    fireEvent.click(within(row).getByRole("button", { name: "Replace" }))
    expect(within(row).getByRole("button", { name: "Connect with GitHub" })).toBeTruthy()

    fireEvent.click(within(row).getByRole("button", { name: "Remove" }))
    expect(await within(row).findByText("Not connected")).toBeTruthy()
    expect(await screen.findByRole("button", { name: "No GitHub account: open Settings → Accounts" })).toBeTruthy()
  })

  it("on a 401, marks the account Reconnect needed with a banner in the project window that opens Settings", async () => {
    const main = fakeMain({ setUp: true, account: octocat })
    await screen.findByRole("button", { name: "GitHub account octocat: open Settings → Accounts" })
    expect(screen.queryByRole("alert")).toBeNull()

    main.unauthorized()
    const banner = await screen.findByRole("alert")
    expect(banner.textContent).toContain("Reconnect needed: GitHub refused the token of octocat. Build is disabled until you reconnect.")

    fireEvent.click(within(banner).getByRole("button", { name: "Reconnect" }))
    const row = within(await screen.findByRole("region", { name: "Accounts" })).getByRole("group", { name: "GitHub" })
    expect(within(row).getByText("Reconnect needed: GitHub refused this account's token.")).toBeTruthy()
    expect(within(row).getByRole("button", { name: "Connect with GitHub" })).toBeTruthy()
  })
})
