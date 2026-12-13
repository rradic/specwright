import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { MessageChannel } from "node:worker_threads"
import { simpleGit } from "simple-git"
import { afterEach, describe, expect, test } from "vitest"
import { connectEngine, portEndpoint, serveProject } from "./index.js"

const open: { close(): void }[] = []
afterEach(() => {
  for (const o of open.splice(0)) o.close()
})

async function repo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "specwright-host-"))
  await simpleGit(root).init(["-b", "main"])
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  return root
}

/** Serves the project at `root` as the engine process does, and connects to it as main does. */
async function served(root: string) {
  const { port1, port2 } = new MessageChannel()
  const server = serveProject(portEndpoint(port1), { root, pollInterval: 60_000 })
  const client = connectEngine(portEndpoint(port2))
  open.push(client, server, port1, port2)
  return client
}

const SPEC = "---\nid: 3\ntitle: Greeting\nstatus: open\nlabels: [spec]\nblocked_by: []\n---\n\nGreet.\n"

describe("serving a project's engine (#38)", () => {
  test("a local project's engine reads its specs from the folder its config names", async () => {
    const root = await repo({
      ".specwright/project.yaml": "source: local\nbase: trunk\npr: none\npaths:\n  specs: docs/specs\n",
      "docs/specs/0003-greeting/spec.md": SPEC
    })
    const engine = await served(root)

    expect(await engine.overview()).toEqual({
      source: "local",
      base: "trunk",
      specs: [{ number: 3, title: "Greeting", open: true, tickets: 0, lane: "spec-3-greeting" }]
    })
  })

  test("a project whose engine can't start answers every call with the reason", async () => {
    const root = await repo({})
    const engine = await served(root)

    await expect(engine.overview()).rejects.toMatchObject({ _tag: "ConfigError", message: expect.stringContaining("project.yaml") })
  })

  test("a GitHub project with no account connected says so", async () => {
    const root = await repo({ ".specwright/project.yaml": "source: github\nbase: main\ngithub:\n  repo: acme/app\n" })
    const engine = await served(root)

    await expect(engine.overview()).rejects.toMatchObject({ message: expect.stringContaining("GitHub account") })
  })
})
