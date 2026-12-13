/**
 * A project's engine as the desktop app hosts it (spec #35, ticket #38): one engine per open
 * project, in its own process. `openProjectEngine` builds it from the project's config, with the
 * tracker its `source` names; `serveProject` serves it on an endpoint through the IPC adapter, so
 * the Electron utility process is only `serveProject(electronPortEndpoint(process.parentPort), …)`.
 */
import { relative } from "node:path"
import { createEngine, type Engine } from "../build/engine.js"
import { containerImages } from "../build/image.js"
import { sandcastleSandbox } from "../build/sandcastle.js"
import { loadProjectConfig, type ProjectConfig } from "../config.js"
import { githubTracker } from "../github/tracker.js"
import { localTracker } from "../local/tracker.js"
import { type Tracker, Unavailable } from "../tracker.js"
import { type Closeable, type Endpoint, serveEngine } from "./ipc.js"

export interface ProjectHostOptions {
  /** The project's folder. */
  readonly root: string
  /** Milliseconds between the GitHub tracker's polls; the host sets it (brief §5). */
  readonly pollInterval: number
  /** The GitHub token the tracker reads issues with; a GitHub project has no tracker without it. */
  readonly githubToken?: string
}

function trackerFor(config: ProjectConfig, options: ProjectHostOptions): Tracker {
  const { root, pollInterval, githubToken } = options
  if (config.source === "local") {
    // The config resolves the specs folder; the tracker takes it relative to the root.
    return localTracker({ root, specsDir: relative(root, config.paths.specs), base: config.base })
  }
  const repo = config.github?.repo
  if (repo === undefined) throw new Unavailable("The project's source is GitHub but project.yaml names no github.repo.")
  if (githubToken === undefined) throw new Unavailable(`No GitHub account is connected, so ${repo}'s issues can't be read.`)
  return githubTracker({ repo, token: githubToken, base: config.base, pollInterval })
}

/** The project's engine: its config loaded, the tracker its source names, the sandbox it configures. */
export async function openProjectEngine(options: ProjectHostOptions): Promise<Engine> {
  const config = await loadProjectConfig(options.root)
  return createEngine({
    root: options.root,
    config,
    tracker: trackerFor(config, options),
    sandbox: sandcastleSandbox({ runtime: config.sandbox }),
    images: containerImages(config.sandbox)
  })
}

/**
 * Serves the project's engine on `endpoint`, listening at once while it opens; one that can't open
 * answers every call with why.
 */
export function serveProject(endpoint: Endpoint, options: ProjectHostOptions): Closeable {
  return serveEngine(
    openProjectEngine(options).catch((e: unknown) => unavailableEngine(e)),
    endpoint
  )
}

/** An engine whose every call rejects with `error`, and whose streams stay quiet. */
function unavailableEngine(error: unknown): Engine {
  const fail = async (): Promise<never> => {
    throw error
  }
  const quiet = () => () => {}
  return {
    plan: fail,
    start: fail,
    retry: fail,
    markReady: fail,
    startOver: fail,
    stopRun: fail,
    stopWorker: fail,
    takeOver: fail,
    handBack: fail,
    discardTakeOver: fail,
    instruct: fail,
    buildImage: fail,
    decisions: fail,
    closeDecision: fail,
    history: fail,
    runs: fail,
    exportRun: fail,
    overview: fail,
    chipChoices: fail,
    attachments: fail,
    item: fail,
    saveItem: fail,
    problems: fail,
    projectFile: fail,
    knowledge: fail,
    knowledgeDocument: fail,
    rules: fail,
    ruleDocument: fail,
    skills: fail,
    skillDocument: fail,
    saveDocument: fail,
    createDocument: fail,
    deleteDocument: fail,
    customizePrompt: fail,
    compareWithDefault: fail,
    revertPrompt: fail,
    inclusion: fail,
    setInclusion: fail,
    rolesMap: fail,
    regenerateRolesMap: fail,
    addRolesImport: fail,
    includedItems: fail,
    skillInclusion: fail,
    setSkillInclusion: fail,
    skillAllowlist: fail,
    trackerTool: fail,
    publishProposal: fail,
    refresh: fail,
    pause: fail,
    resume: fail,
    subscribe: quiet,
    subscribeOutput: quiet,
    subscribeOverview: quiet,
    subscribeLibrary: quiet
  }
}
