import { QueryClient } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { OnboardingAnswers, ProjectSettingsView, SettingsResult } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge } from "../bridge/fakeBridge"
import { ProjectData } from "../data/ProjectData"
import { ProjectWindow } from "../projects/ProjectWindow"
import type { ScreenDefinition } from "../screens/registry"

const overview: ScreenDefinition = { id: "overview", label: "screen.overview", icon: () => null, component: () => null }

const saved: ProjectSettingsView = {
  questions: [
    {
      id: "pr",
      options: [{ value: "github" }, { value: "none" }],
      recommended: "github",
      reason: { kind: "githubRemote", repo: "acme/shop" },
      answer: "github"
    },
    { id: "base", options: [{ value: "main" }], recommended: "main", reason: { kind: "originHead", branch: "main" }, answer: "main" }
  ],
  settled: {
    maxParallel: 4,
    readyBy: "human",
    models: { implementer: "claude-opus-5-5", reviewer: "claude-opus-5-5", fixer: "claude-sonnet-5-5" }
  },
  models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  readyBy: ["human"]
}

/** A set-up project whose `project.yaml` write is held until the test settles it, so the screen can be read in between. */
function renderProject() {
  const client = new QueryClient()
  const changes: OnboardingAnswers[] = []
  const overviewReads: string[] = []
  let settle: { resolve: (v: SettingsResult) => void; reject: (e: Error) => void } | undefined
  const bridge = createFakeBridge({
    projectInfo: async (path) => ({ path, name: "shop", source: "github" }),
    credentials: async () => [],
    projectSettings: async () => ({ ok: true, view: saved }),
    overview: async (project) => {
      overviewReads.push(project)
      return { source: "github", base: "main", specs: [] }
    },
    saveProjectSettings: ({ change }) => {
      changes.push(change)
      return new Promise((resolve, reject) => {
        settle = { resolve, reject }
      })
    }
  })
  render(
    <BridgeProvider bridge={bridge}>
      <ProjectData project="/work/shop" client={client}>
        <ProjectWindow project="/work/shop" screens={[overview]} />
      </ProjectData>
    </BridgeProvider>
  )
  return { client, changes, overviewReads, write: () => settle! }
}

async function openProjectSettings() {
  fireEvent.click(await screen.findByRole("button", { name: "Settings" }))
  return screen.findByRole("region", { name: "Project" })
}

describe("Settings → Project", () => {
  it("shows a change at once, and when the write fails rolls it back with a notice saying why", async () => {
    const { changes, write } = renderProject()
    const project = await openProjectSettings()
    const parallel = (await within(project).findByLabelText("Tickets built in parallel")) as HTMLSelectElement
    expect(parallel.value).toBe("4")

    fireEvent.change(parallel, { target: { value: "2" } })

    await waitFor(() => expect(parallel.value).toBe("2"))
    expect(changes).toEqual([{ maxParallel: 2 }])
    write().resolve({ ok: false, refusal: "parallelLimit" })
    expect(
      await within(project).findByText("The change was not saved and has been undone: the parallel limit must be a whole number above 0.")
    ).toBeTruthy()
    expect(parallel.value).toBe("4")
  })

  it("words an unexpected failure from the locale, not from the error's text", async () => {
    const { write } = renderProject()
    const project = await openProjectSettings()
    const parallel = (await within(project).findByLabelText("Tickets built in parallel")) as HTMLSelectElement

    fireEvent.change(parallel, { target: { value: "2" } })
    await waitFor(() => expect(parallel.value).toBe("2"))
    write().reject(new Error("Error invoking remote method 'specwright:saveProjectSettings': EACCES"))

    expect(await within(project).findByText("The change was not saved and has been undone: the write failed unexpectedly.")).toBeTruthy()
    expect(parallel.value).toBe("4")
  })

  it("keeps a second change on screen when the first one's write fails", async () => {
    const { changes, write } = renderProject()
    const project = await openProjectSettings()
    const parallel = (await within(project).findByLabelText("Tickets built in parallel")) as HTMLSelectElement
    const implementer = (await within(project).findByLabelText("Implementer")) as HTMLSelectElement

    fireEvent.change(parallel, { target: { value: "2" } })
    fireEvent.change(implementer, { target: { value: "claude-haiku-5-5" } })
    await waitFor(() => expect(implementer.value).toBe("claude-haiku-5-5"))
    expect(changes).toEqual([{ maxParallel: 2 }])
    write().resolve({ ok: false, refusal: "parallelLimit" })

    await waitFor(() => expect(changes).toEqual([{ maxParallel: 2 }, { models: { implementer: "claude-haiku-5-5" } }]))
    expect(implementer.value).toBe("claude-haiku-5-5")
  })

  it("reads the Overview again once a change is saved, since the engine restarted on the new config", async () => {
    const { overviewReads, write } = renderProject()
    const project = await openProjectSettings()
    const parallel = (await within(project).findByLabelText("Tickets built in parallel")) as HTMLSelectElement

    fireEvent.change(parallel, { target: { value: "2" } })
    await waitFor(() => expect(parallel.value).toBe("2"))
    const readsBefore = overviewReads.length
    write().resolve({ ok: true, view: { ...saved, settled: { ...saved.settled, maxParallel: 2 } } })

    await waitFor(() => expect(overviewReads.length).toBeGreaterThan(readsBefore))
  })

  it("edits a field onboarding asked through the same cards, and keeps what the engine saved", async () => {
    const { changes, write } = renderProject()
    const project = await openProjectSettings()
    const pr = await within(project).findByRole("group", { name: "Where do lanes go when a run ends?" })

    fireEvent.click(within(pr).getByRole("button", { name: /No pull requests/ }))

    await waitFor(() =>
      expect(
        within(pr)
          .getByRole("button", { name: /No pull requests/ })
          .getAttribute("aria-pressed")
      ).toBe("true")
    )
    expect(changes).toEqual([{ pr: "none" }])
    write().resolve({
      ok: true,
      view: { ...saved, questions: saved.questions.map((q) => (q.id === "pr" ? { ...q, answer: "none" } : q)) }
    })
    await waitFor(() =>
      expect(
        within(pr)
          .getByRole("button", { name: /No pull requests/ })
          .getAttribute("aria-pressed")
      ).toBe("true")
    )
    expect(within(project).queryByRole("alert")).toBeNull()
  })

  it("edits the agents per role, a field Skip settled", async () => {
    const { changes } = renderProject()
    const project = await openProjectSettings()

    fireEvent.change(await within(project).findByLabelText("Implementer"), { target: { value: "claude-sonnet-5-5" } })

    await waitFor(() => expect(changes).toEqual([{ models: { implementer: "claude-sonnet-5-5" } }]))
    expect((within(project).getByLabelText("Implementer") as HTMLSelectElement).value).toBe("claude-sonnet-5-5")
  })
})
