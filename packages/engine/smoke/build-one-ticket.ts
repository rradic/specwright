// Manual smoke test of the real sandbox (#31), outside the gate: builds the default image, then one
// ticket of a sample repo with Docker (or Podman) and Claude Code. Needs a container runtime, git's
// user.name/user.email, and a Claude credential in the environment. From the repo root:
//
//   pnpm --filter @specwright/core --filter @specwright/engine build
//   CLAUDE_CODE_OAUTH_TOKEN=… node packages/engine/smoke/build-one-ticket.ts [docker|podman]
//
// (ANTHROPIC_API_KEY works in place of CLAUDE_CODE_OAUTH_TOKEN.) It passes when the run finishes
// `done` with ticket #2 merged into `spec-1-greeting` of the sample repo, whose path it prints.
import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { containerImages, createEngine, loadProjectConfig, localTracker, sandcastleSandbox } from "@specwright/engine"

const runtime = process.argv[2] === "podman" ? "podman" : "docker"
const claude = process.env.CLAUDE_CODE_OAUTH_TOKEN ?? process.env.ANTHROPIC_API_KEY
if (!claude) throw new Error("Set CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY.")

const FILES: Record<string, string> = {
  "README.md": "# Greeting\n",
  ".specwright/project.yaml": `source: local\nbase: main\npr: none\nsandbox: ${runtime}\nbuild:\n  gates:\n    merge: ["grep -q 'hello, world' hello.txt"]\n`,
  "specs/0001-greeting/spec.md":
    "---\nid: 1\ntitle: Greeting\nstatus: open\nlabels: [spec]\nblocked_by: []\n---\n\n## Problem\n\nThe repo greets nobody.\n",
  "specs/0001-greeting/tickets/0002-say-hello.md":
    "---\nid: 2\ntitle: Say hello\nparent: 1\nstatus: open\nlabels: [ticket, ready-for-agent]\nblocked_by: []\n---\n\n## What to build\n\nA file `hello.txt` at the repo root holding the line `hello, world`.\n\n## Touches\n\n- `greeting`\n"
}

const root = await mkdtemp(join(tmpdir(), "specwright-smoke-"))
for (const [path, content] of Object.entries(FILES)) {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), content)
}
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" })
git("init", "-q", "-b", "main")
git("add", ".")
git("commit", "-q", "-m", "Seed")
console.log(`Sample repo: ${root}`)

const config = await loadProjectConfig(root)
const engine = createEngine({
  root,
  config,
  tracker: localTracker({ root, specsDir: "specs", base: config.base }),
  sandbox: sandcastleSandbox({ runtime }),
  images: containerImages(runtime)
})

const built = await engine.buildImage((chunk) => process.stdout.write(chunk))
if (!built.ok) throw new Error(`Image build failed: ${built.reason}`)
console.log(`Image: ${built.image}`)

engine.subscribeOutput((block) => {
  const text =
    block.kind === "text"
      ? block.text
      : block.kind === "tool-call"
        ? `→ ${block.name} ${block.input}\n`
        : block.kind === "tool-result"
          ? `← ${block.output}\n`
          : block.chunk
  process.stdout.write(`[#${block.ticket ?? "lane"} ${block.role}] ${text}`)
})
const finished = new Promise<string>((resolve) =>
  engine.subscribe((event) => {
    console.log(`event: ${JSON.stringify(event)}`)
    if (event.kind === "run.finish") resolve(event.reason)
  })
)
const started = await engine.start(1, { credentials: { claude } })
if (!started.ok) throw new Error(`Start refused: ${started.reason}`)
const reason = await finished
console.log(git("log", "--oneline", "--graph", "main..spec-1-greeting"))
console.log(reason === "done" ? "SMOKE PASSED" : `SMOKE FAILED: the run finished ${reason}`)
process.exitCode = reason === "done" ? 0 : 1
