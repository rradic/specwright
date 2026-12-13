import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { ImageBuilt, OnboardingRequest, OnboardingView, SandboxRuntime, SandboxStatus } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { ProjectData } from "../data/ProjectData"
import { Onboarding } from "../onboarding/Onboarding"
import { Overview } from "../overview/Overview"
import { ProjectWindow } from "../projects/ProjectWindow"
import type { ScreenDefinition } from "../screens/registry"

const PROJECT = "/work/shop"
const TAG = "specwright-shop:bb57c7da220a"
const notInstalled = (runtime: SandboxRuntime = "docker"): SandboxStatus => ({ runtime, state: "notInstalled" })
const notRunning = (runtime: SandboxRuntime = "docker"): SandboxStatus => ({ runtime, state: "notRunning" })
const image = (state: "built" | "stale" | "missing", runtime: SandboxRuntime = "docker"): SandboxStatus => ({
  runtime,
  state: "running",
  image: { tag: TAG, state }
})

/** Records which sandbox calls the screen made; `status` is what the machine has now, and building makes the image current. */
function machine(initial: SandboxStatus, built: ImageBuilt = { ok: true, image: TAG }) {
  const state = { status: initial }
  const calls = { download: [] as SandboxRuntime[], start: [] as SandboxRuntime[], build: [] as OnboardingRequest[], status: 0 }
  let finish: (() => void) | undefined
  const impl: FakeBridgeImpl = {
    sandboxStatus: async () => {
      calls.status++
      return state.status
    },
    openSandboxDownload: async (runtime) => {
      calls.download.push(runtime)
      return undefined
    },
    startSandbox: async (runtime) => {
      calls.start.push(runtime)
      return undefined
    },
    buildImage: (request) => {
      calls.build.push(request)
      // The build ends when the test says so, after its output has streamed.
      return new Promise((resolve) => {
        finish = () => {
          if (built.ok) state.status = image("built", state.status.runtime)
          resolve(built)
        }
      })
    }
  }
  return { state, calls, impl, finish: () => act(() => finish?.()) }
}

const SCAN: OnboardingView["scan"] = {
  root: PROJECT,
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
}

/** Onboarding with only the sandbox question, answered as the engine's plan does from the machine's status. */
function renderOnboarding(initial: SandboxStatus, built?: ImageBuilt) {
  const m = machine(initial, built)
  let reads = 0
  const bridge = createFakeBridge({
    ...m.impl,
    onboarding: async (): Promise<OnboardingView> => {
      reads++
      const status = m.state.status
      const ready = status.state === "running" && status.image.state === "built"
      return {
        scan: SCAN,
        questions: [
          {
            id: "sandbox",
            options: [{ value: status.runtime }],
            recommended: status.runtime,
            reason: { kind: "sandbox", status },
            ...(ready ? { answer: status.runtime } : {})
          }
        ],
        yaml: []
      }
    }
  })
  render(
    <BridgeProvider bridge={bridge}>
      <QueryClientProvider client={new QueryClient()}>
        <Onboarding project={PROJECT} onCreated={() => {}} />
      </QueryClientProvider>
    </BridgeProvider>
  )
  return { ...m, bridge, reads: () => reads }
}

const question = () => screen.findByRole("group", { name: "Sandbox for builds" })
const buttons = async () =>
  within(await question())
    .queryAllByRole("button")
    .map((b) => b.textContent)

describe("onboarding's sandbox question (#44)", () => {
  it.each([
    [notInstalled(), "Docker isn't installed. Builds run in its containers.", ["Download"]],
    [notRunning(), "Docker is installed but not running.", ["Start Docker"]],
    [notRunning("podman"), "Podman is installed but not running.", ["Start Podman"]],
    [image("missing"), "Docker is running. The image for the current Dockerfile isn't built yet.", ["Build image"]],
    [image("stale"), "Docker is running. The Dockerfile changed since the image was built.", ["Rebuild image"]],
    [image("built"), "Docker is running and the image for the current Dockerfile is built.", []]
  ] as const)("shows the state and its single action (%o)", async (status, text, actions) => {
    renderOnboarding(status)
    expect(within(await question()).getByRole("status").textContent).toBe(text)
    expect(await buttons()).toEqual(actions)
  })

  it("Download opens the vendor's page for the configured runtime and checks again", async () => {
    const { calls, reads } = renderOnboarding(notInstalled("podman"))
    fireEvent.click(within(await question()).getByRole("button", { name: "Download" }))

    await waitFor(() => expect(calls.download).toEqual(["podman"]))
    await waitFor(() => expect(reads()).toBe(2))
    expect(await within(await question()).findByText("Checking again until Podman is installed…")).toBeTruthy()
  })

  it("Start Docker starts it and checks again, the question moving on once it runs", async () => {
    const { calls, reads } = renderOnboarding(notRunning())
    fireEvent.click(within(await question()).getByRole("button", { name: "Start Docker" }))
    await waitFor(() => expect(calls.start).toEqual(["docker"]))
    await waitFor(() => expect(reads()).toBe(2))
    expect(within(await question()).getByText("Waiting for Docker to start…")).toBeTruthy()
  })

  it("Build image streams into the pane and clears the question once built", async () => {
    const { calls, bridge, finish } = renderOnboarding(image("missing"))
    fireEvent.click(within(await question()).getByRole("button", { name: "Build image" }))

    expect(await within(await question()).findByRole("region", { name: "Image build output" })).toBeTruthy()
    expect(within(await question()).getByRole("button", { name: "Build image" })).toHaveProperty("disabled", true)
    expect(calls.build).toEqual([{ project: PROJECT, answers: {} }])
    act(() => bridge.emit("imageOutput", "#1 [internal] load build definition from Dockerfile\n"))
    finish()

    await waitFor(async () =>
      expect(within(await question()).getByRole("status").textContent).toBe(
        "Docker is running and the image for the current Dockerfile is built."
      )
    )
    expect(await buttons()).toEqual([])
    expect(screen.getByRole("button", { name: "Create project" })).toHaveProperty("disabled", false)
  })

  it("says why a build failed, leaving the question open", async () => {
    const { finish } = renderOnboarding(image("missing"), { ok: false, reason: "docker build exited with code 1." })
    fireEvent.click(within(await question()).getByRole("button", { name: "Build image" }))
    finish()

    expect((await within(await question()).findByRole("alert")).textContent).toBe(
      "The image build failed: docker build exited with code 1."
    )
    expect(screen.getByRole("button", { name: "Create project" })).toHaveProperty("disabled", true)
  })
})

const overviewScreen: ScreenDefinition = { id: "overview", label: "screen.overview", icon: () => null, component: () => null }

function renderProject(status: SandboxStatus) {
  const m = machine(status)
  const bridge: FakeBridge = createFakeBridge({
    ...m.impl,
    projectInfo: async (path) => ({ path, name: "shop", source: "local" }),
    credentials: async () => []
  })
  render(
    <BridgeProvider bridge={bridge}>
      <ProjectData project={PROJECT} client={new QueryClient()}>
        <ProjectWindow project={PROJECT} screens={[overviewScreen]} />
      </ProjectData>
    </BridgeProvider>
  )
  return m
}

describe("the Dockerfile changed banner (#44)", () => {
  it("shows on a stale image and rebuilds only on click, going once the image is current", async () => {
    const { calls, finish } = renderProject(image("stale"))
    const banner = await screen.findByText(/^Dockerfile changed:/)
    expect(calls.build).toEqual([])

    fireEvent.click(within(banner.closest("[role=alert]") as HTMLElement).getByRole("button", { name: "Rebuild image" }))
    expect(await screen.findByRole("region", { name: "Image build output" })).toBeTruthy()
    expect(calls.build).toEqual([{ project: PROJECT, answers: {} }])
    finish()

    await waitFor(() => expect(screen.queryByText(/^Dockerfile changed:/)).toBeNull())
  })

  it.each([image("built"), image("missing"), notRunning(), notInstalled()])("is absent otherwise (%o)", async (status) => {
    const { calls } = renderProject(status)
    await waitFor(() => expect(calls.status).toBeGreaterThan(0))
    await act(async () => {})
    expect(screen.queryByText(/^Dockerfile changed:/)).toBeNull()
  })
})

describe("the Overview's sandbox and image (#44)", () => {
  it.each([
    [image("stale"), "Docker running", "Dockerfile changed"],
    [image("built", "podman"), "Podman running", "Built"],
    [image("missing"), "Docker running", "Not built"],
    [notRunning(), "Docker not running", "Unknown until Docker runs"],
    [notInstalled(), "Docker not installed", "Unknown until Docker runs"]
  ] as const)("shows %o as %s, image %s", async (status, sandbox, img) => {
    const { impl } = machine(status)
    const bridge = createFakeBridge({ ...impl, overview: async () => ({ source: "local", base: "main", specs: [] }) })
    render(
      <BridgeProvider bridge={bridge}>
        <ProjectData project={PROJECT} client={new QueryClient()}>
          <Overview />
        </ProjectData>
      </BridgeProvider>
    )
    const list = await screen.findByLabelText("Sandbox")
    await waitFor(() =>
      expect(
        within(list)
          .getAllByRole("definition")
          .map((d) => d.textContent)
      ).toEqual([sandbox, img])
    )
  })
})
