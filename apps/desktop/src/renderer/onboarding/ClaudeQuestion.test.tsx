import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { OnboardingView, Question, TerminalSize } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge } from "../bridge/fakeBridge"
import { Onboarding } from "./Onboarding"

const token = `sk-ant-oat01-${"Xq3v_kP2".repeat(12)}`

/**
 * Onboarding on a machine without a Claude credential. The fake plays main: `capture` stores a
 * token and reports it as main does once its capture finds one in the terminal's output.
 */
function renderOnboarding() {
  let stored: string | undefined
  const started: TerminalSize[] = []
  const typed: string[] = []
  const claude: Question = {
    id: "claude",
    options: [{ value: "oauthToken" }, { value: "apiKey" }],
    recommended: "oauthToken",
    reason: { kind: "subscription" }
  }
  const bridge = createFakeBridge({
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
        claude: true
      },
      questions: [stored === undefined ? claude : { ...claude, answer: "oauthToken" }],
      yaml: []
    }),
    credentials: async () => (stored === undefined ? [] : [{ kind: "claude", label: "oauthToken", lastFour: stored.slice(-4) }]),
    setupTokenStart: async ({ size }) => {
      started.push(size)
      return undefined
    },
    terminalInput: async ({ data }) => {
      typed.push(data)
      return undefined
    }
  })
  render(
    <BridgeProvider bridge={bridge}>
      <QueryClientProvider client={new QueryClient()}>
        <Onboarding project="/work/shop" onCreated={() => {}} />
      </QueryClientProvider>
    </BridgeProvider>
  )
  const output = (data: string) => act(() => bridge.emit("terminalOutput", data))
  const capture = () =>
    act(() => {
      stored = token
      bridge.emit("claudeCaptured", { ok: true, summary: { kind: "claude", label: "oauthToken", lastFour: token.slice(-4) } })
    })
  return { bridge, started, typed, output, capture }
}

const question = () => screen.findByRole("group", { name: "Claude for builds" })

describe("Claude for builds in the embedded terminal (#43)", () => {
  it("runs claude setup-token in the terminal and is answered once a token is captured from its output", async () => {
    const { started, output, capture } = renderOnboarding()
    fireEvent.click(within(await question()).getByRole("button", { name: "Run claude setup-token" }))
    expect(started).toEqual([{ cols: 80, rows: 14 }])

    output("Paste code here if prompted\r\n> ")
    output(`\r\nYour OAuth token (valid for 1 year):\r\n\r\n${token}\r\n\r\nStore this token securely.\r\n`)
    capture()

    expect(await within(await question()).findByText("Connected with an OAuth token")).toBeTruthy()
    expect(within(await question()).queryByRole("region", { name: "Terminal" })).toBeNull()
  })

  it("leaves the paste field as the way forward when the command ends without a token", async () => {
    const { bridge, output } = renderOnboarding()
    fireEvent.click(within(await question()).getByRole("button", { name: "Run claude setup-token" }))
    output("OAuth error: Request failed with status code 400\r\n")
    act(() => bridge.emit("terminalExit", 1))

    const q = await question()
    expect(within(q).getByRole("status").textContent).toBe("The command ended with code 1.")
    expect(within(q).getByRole("button", { name: "Run it again" })).toBeTruthy()
    expect(within(q).getByLabelText("Claude token or API key")).toBeTruthy()
    expect(within(q).queryByText("Connected with an OAuth token")).toBeNull()
  })

  it("says why a captured token was not stored", async () => {
    const { bridge } = renderOnboarding()
    await question()
    act(() => bridge.emit("claudeCaptured", { ok: false, refusal: "keychain" }))
    expect((await within(await question()).findByRole("alert")).textContent).toMatch(/^A token was found in the output but not stored: /)
  })
})
