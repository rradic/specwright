/**
 * Whether the configured sandbox works before the first build (spec #35, ticket #44): the container
 * runtime (Docker or Podman) installed, running, and holding the image for the current Dockerfile
 * (`effectiveImage`'s tag). Every question goes to the runtime's CLI through a `CommandRunner`, a
 * fake one in the tests.
 */
import { buildEffectiveImage, containerImages, effectiveImage, type ImageBuilt, type Images } from "../build/image.js"
import type { ProjectConfig } from "../config.js"
import type { CommandRunner } from "../github-auth/github-auth.js"
import { projectSandbox } from "./apply.js"
import type { OnboardingAnswers } from "./plan.js"

export type SandboxRuntime = ProjectConfig["sandbox"]

/** The image for the current Dockerfile: built; only an earlier Dockerfile's image exists (stale); or no image of the project. */
export type ImageState = "built" | "stale" | "missing"

export type SandboxStatus =
  | { readonly runtime: SandboxRuntime; readonly state: "notInstalled" }
  | { readonly runtime: SandboxRuntime; readonly state: "notRunning" }
  | { readonly runtime: SandboxRuntime; readonly state: "running"; readonly image: { readonly tag: string; readonly state: ImageState } }

/** What the sandbox status reads of a project's config. */
export type SandboxConfig = Pick<ProjectConfig, "sandbox" | "github">

/** The vendor's page to download each runtime from, opened by "Download". */
export const SANDBOX_DOWNLOAD: Readonly<Record<SandboxRuntime, string>> = {
  docker: "https://www.docker.com/products/docker-desktop/",
  podman: "https://podman-desktop.io/downloads"
}

const isMissing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT"

/**
 * The configured runtime's state: `<runtime> info` failing to spawn means it is not installed, and
 * exiting non-zero that its daemon (Docker Desktop, the Podman machine) is not running. When it
 * runs, `image inspect` asks for the current tag and `image ls -q` for any image of the project.
 */
export async function sandboxStatus(root: string, config: SandboxConfig, run: CommandRunner): Promise<SandboxStatus> {
  const runtime = config.sandbox
  try {
    if ((await run(runtime, ["info"])).exitCode !== 0) return { runtime, state: "notRunning" }
  } catch (e) {
    // A runtime whose `info` cannot answer (killed at a timeout, a hung daemon) is not running, never an error.
    return { runtime, state: isMissing(e) ? "notInstalled" : "notRunning" }
  }
  const { tag } = await effectiveImage(root, config)
  if ((await run(runtime, ["image", "inspect", tag])).exitCode === 0) return { runtime, state: "running", image: { tag, state: "built" } }
  const repository = tag.slice(0, tag.lastIndexOf(":"))
  const earlier = await run(runtime, ["image", "ls", "-q", repository])
  const stale = earlier.exitCode === 0 && earlier.stdout.trim() !== ""
  return { runtime, state: "running", image: { tag, state: stale ? "stale" : "missing" } }
}

/**
 * "Start Docker": opens Docker Desktop (macOS's `open -a Docker`, which returns at once, so the
 * caller rechecks), or starts the Podman machine. Rejects with the runtime's output when it fails.
 */
export async function startSandbox(runtime: SandboxRuntime, run: CommandRunner): Promise<void> {
  const [command, args] = runtime === "docker" ? ["open", ["-a", "Docker"]] : ["podman", ["machine", "start"]]
  const result = await run(command, args)
  if (result.exitCode !== 0) throw new Error(result.stderr.trim() || `${command} ${args.join(" ")} exited with code ${result.exitCode}.`)
}

/** The status of the sandbox the project has, or onboarding's `answers` would give it (`projectSandbox`). */
export async function projectSandboxStatus(root: string, answers: OnboardingAnswers, run: CommandRunner): Promise<SandboxStatus> {
  return sandboxStatus(root, await projectSandbox(root, answers), run)
}

/**
 * "Build image": builds the image for the current Dockerfile with the project's runtime, set up or
 * still in onboarding, streaming the runtime's output; a failed build is a value with its reason.
 */
export async function buildProjectImage(
  root: string,
  answers: OnboardingAnswers,
  onOutput: (chunk: string) => void,
  images: (runtime: SandboxRuntime) => Images = containerImages
): Promise<ImageBuilt> {
  try {
    const config = await projectSandbox(root, answers)
    return await buildEffectiveImage(root, config, images(config.sandbox), onOutput)
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) }
  }
}
