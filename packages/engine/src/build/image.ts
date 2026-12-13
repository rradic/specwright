/**
 * The sandbox image (spec #19): the engine ships a default Dockerfile, a project's
 * `.specwright/Dockerfile` replaces it, and the image is `specwright-<repo-slug>:<hash of the
 * Dockerfile>`, so the tag changes exactly when the Dockerfile's content does. Whether an image is
 * built, and building it, go through the `Images` port: `containerImages` over docker or podman,
 * a fake in the tests.
 */
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { fileURLToPath } from "node:url"
import { PROJECT_DIR, type ProjectConfig } from "../config.js"

/** The Dockerfile the engine ships: Node LTS, corepack, git and Claude Code. */
export const DEFAULT_DOCKERFILE = fileURLToPath(new URL("./defaults/Dockerfile", import.meta.url))

export interface Image {
  /** `specwright-<repo-slug>:<first 12 hex digits of the Dockerfile's sha256>`. */
  readonly tag: string
  /** The effective Dockerfile: the project's, else the engine's default. */
  readonly dockerfile: string
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")

const readIfAny = (path: string) =>
  readFile(path, "utf8").catch((e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? undefined : Promise.reject(e)))

/** The image a run needs, from the Dockerfile on disk now. The slug is `github.repo` (`owner-name`), else the repo's folder name. */
export async function effectiveImage(root: string, config: Pick<ProjectConfig, "github">): Promise<Image> {
  const own = join(root, PROJECT_DIR, "Dockerfile")
  const ownText = await readIfAny(own)
  const dockerfile = ownText === undefined ? DEFAULT_DOCKERFILE : own
  const text = ownText ?? (await readFile(DEFAULT_DOCKERFILE, "utf8"))
  const hash = createHash("sha256").update(text).digest("hex").slice(0, 12)
  const name = slug(config.github?.repo ?? basename(root)) || "project"
  return { tag: `specwright-${name}:${hash}`, dockerfile }
}

/** The container runtime's image store. */
export interface Images {
  exists(tag: string): Promise<boolean>
  /** Builds the image, streaming the runtime's output; rejects when the build fails. */
  build(image: Image, onOutput: (chunk: string) => void): Promise<void>
}

function spawnRuntime(command: string, args: readonly string[], onOutput?: (chunk: string) => void): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] })
    child.stdout.on("data", (c: Buffer) => onOutput?.(c.toString()))
    child.stderr.on("data", (c: Buffer) => onOutput?.(c.toString()))
    child.on("error", reject)
    child.on("close", (code) => resolve(code ?? 1))
  })
}

/**
 * `docker` or `podman`'s image store. The build passes the host's UID/GID as `AGENT_UID`/`AGENT_GID`,
 * which the default Dockerfile gives its `agent` user, so the worktree the sandbox bind-mounts
 * stays the host user's.
 */
export function containerImages(runtime: "docker" | "podman"): Images {
  return {
    exists: async (tag) => (await spawnRuntime(runtime, ["image", "inspect", tag])) === 0,
    async build(image, onOutput) {
      const ids = [`AGENT_UID=${process.getuid?.() ?? 1000}`, `AGENT_GID=${process.getgid?.() ?? 1000}`]
      // An empty context: the Dockerfile's folder holds worktrees and logs that must not be sent to the daemon.
      const context = await mkdtemp(join(tmpdir(), "specwright-image-"))
      const args = ["build", "-t", image.tag, "-f", image.dockerfile, ...ids.flatMap((a) => ["--build-arg", a]), context]
      onOutput(`$ ${runtime} ${args.join(" ")}\n`)
      const code = await spawnRuntime(runtime, args, onOutput).finally(() => rm(context, { recursive: true, force: true }))
      if (code !== 0) throw new Error(`${runtime} build exited with code ${code}.`)
    }
  }
}

/** What "Build image" gives back: the built tag, or why it failed. */
export type ImageBuilt = { readonly ok: true; readonly image: string } | { readonly ok: false; readonly reason: string }

/** Builds the image for the current Dockerfile, streaming the runtime's output; a failed build is a value with its reason. */
export async function buildEffectiveImage(
  root: string,
  config: Pick<ProjectConfig, "github">,
  images: Images,
  onOutput: (chunk: string) => void
): Promise<ImageBuilt> {
  try {
    const image = await effectiveImage(root, config)
    await images.build(image, onOutput)
    return { ok: true, image: image.tag }
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) }
  }
}
