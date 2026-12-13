import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { fakeImages } from "../build/image.fake.js"
import type { CommandRunner } from "../github-auth/github-auth.js"
import { buildProjectImage, sandboxStatus } from "./sandbox.js"

const RIVET = { github: { repo: "rradic/Rivet" } }
// sha256("FROM scratch\n") = bb57c7da220a8753…
const CURRENT = "specwright-rradic-rivet:bb57c7da220a"
const OLDER = "specwright-rradic-rivet:0123456789ab"

async function repo(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "specwright-sandbox-"))
  await mkdir(join(root, ".specwright"), { recursive: true })
  await writeFile(join(root, ".specwright", "Dockerfile"), "FROM scratch\n")
  return root
}

interface Runtime {
  readonly installed: boolean
  readonly running: boolean
  /** The tags the runtime's image store holds. */
  readonly images: readonly string[]
}

/** A docker or podman CLI as a command runner: `info`, `image inspect <tag>` and `image ls -q <repository>`. */
function fakeRuntime(name: "docker" | "podman", { installed, running, images }: Runtime): CommandRunner {
  const exit = (exitCode: number, stdout = "") => ({ exitCode, stdout, stderr: "" })
  return async (command, args) => {
    if (command !== name || !installed) throw Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT" })
    if (!running) return exit(name === "docker" ? 1 : 125)
    const [verb, sub, ...rest] = args
    if (verb === "info") return exit(0, "Server: …")
    if (verb === "image" && sub === "inspect") return exit(images.includes(rest[0] ?? "") ? 0 : 1)
    if (verb === "image" && sub === "ls" && rest[0] === "-q") {
      const ids = images.filter((tag) => tag.split(":")[0] === rest[1]).map((_, i) => `sha${i}`)
      return exit(0, ids.map((id) => `${id}\n`).join(""))
    }
    throw new Error(`unexpected: ${command} ${args.join(" ")}`)
  }
}

describe.each(["docker", "podman"] as const)("sandboxStatus with %s", (runtime) => {
  const config = { ...RIVET, sandbox: runtime }

  test("not installed", async () => {
    const run = fakeRuntime(runtime, { installed: false, running: false, images: [] })
    expect(await sandboxStatus(await repo(), config, run)).toEqual({ runtime, state: "notInstalled" })
  })

  test("an info that times out is not running, not an error", async () => {
    const run: CommandRunner = async () => {
      throw new Error("Command failed: killed")
    }
    expect(await sandboxStatus(await repo(), config, run)).toEqual({ runtime, state: "notRunning" })
  })

  test("installed but not running", async () => {
    const run = fakeRuntime(runtime, { installed: true, running: false, images: [CURRENT] })
    expect(await sandboxStatus(await repo(), config, run)).toEqual({ runtime, state: "notRunning" })
  })

  test("running with the image for the current Dockerfile", async () => {
    const run = fakeRuntime(runtime, { installed: true, running: true, images: [OLDER, CURRENT] })
    expect(await sandboxStatus(await repo(), config, run)).toEqual({ runtime, state: "running", image: { tag: CURRENT, state: "built" } })
  })

  test("running with only an image of an earlier Dockerfile: stale", async () => {
    const run = fakeRuntime(runtime, { installed: true, running: true, images: [OLDER, "specwright-other:bb57c7da220a"] })
    expect(await sandboxStatus(await repo(), config, run)).toEqual({ runtime, state: "running", image: { tag: CURRENT, state: "stale" } })
  })

  test("running with no image of the project at all: missing", async () => {
    const run = fakeRuntime(runtime, { installed: true, running: true, images: ["specwright-other:bb57c7da220a"] })
    expect(await sandboxStatus(await repo(), config, run)).toEqual({ runtime, state: "running", image: { tag: CURRENT, state: "missing" } })
  })
})

describe("buildProjectImage", () => {
  test("builds the current Dockerfile's image with the project's runtime, streaming its output", async () => {
    const root = await repo()
    await writeFile(join(root, ".specwright", "project.yaml"), "source: local\npr: none\nsandbox: podman\n")
    const folder = root.split("/").at(-1)?.toLowerCase()
    const images = fakeImages()
    const runtimes: string[] = []
    const output: string[] = []

    const built = await buildProjectImage(
      root,
      {},
      (chunk) => output.push(chunk),
      (runtime) => {
        runtimes.push(runtime)
        return images
      }
    )

    expect(built).toEqual({ ok: true, image: `specwright-${folder}:bb57c7da220a` })
    expect(runtimes).toEqual(["podman"])
    expect([...images.built]).toEqual([`specwright-${folder}:bb57c7da220a`])
    expect(output.join("")).toContain("building")
  })

  test("a failed build is a value with the runtime's reason", async () => {
    const failing = { exists: async () => false, build: async () => Promise.reject(new Error("docker build exited with code 1.")) }
    expect(
      await buildProjectImage(
        await repo(),
        {},
        () => {},
        () => failing
      )
    ).toEqual({ ok: false, reason: "docker build exited with code 1." })
  })
})
