import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { ProjectSource } from "../../shared/bridge"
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
})
