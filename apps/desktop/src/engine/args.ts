/** The flags main forks the engine process with, and their reading back from `process.argv`. */
export interface EngineArgs {
  readonly root: string
  readonly pollInterval: number
}

/** What the engine process serves its project with: the flags, and the GitHub token its tracker reads issues with. */
export interface EngineOptions extends EngineArgs {
  readonly githubToken?: string
}

/**
 * The environment variable main hands the GitHub token in: never a flag, which `ps` shows to every
 * user. The engine process removes it from its environment on start, so no child inherits it.
 */
export const GITHUB_TOKEN_ENV = "SPECWRIGHT_GITHUB_TOKEN"

/** The arguments `utilityProcess.fork` passes the engine process. */
export const toEngineArgs = ({ root, pollInterval }: EngineArgs): string[] => [`--project=${root}`, `--poll-interval=${pollInterval}`]

/** The environment `utilityProcess.fork` gives the engine process: main's, with the GitHub token when an account is connected. */
export const toEngineEnv = (env: NodeJS.ProcessEnv, githubToken: string | undefined): NodeJS.ProcessEnv => {
  const { [GITHUB_TOKEN_ENV]: _inherited, ...rest } = env
  return githubToken === undefined ? rest : { ...rest, [GITHUB_TOKEN_ENV]: githubToken }
}

/** Reads the flags wherever they sit in `argv`, so the runtime's own leading entries don't matter. */
export function engineArgs(argv: readonly string[]): EngineArgs {
  const flag = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
  const root = flag("project")
  const pollInterval = Number(flag("poll-interval"))
  if (root === undefined || !Number.isFinite(pollInterval))
    throw new Error(`The engine process needs --project and --poll-interval, got ${argv.join(" ")}.`)
  return { root, pollInterval }
}

/** The flags, and the GitHub token taken out of `env` so nothing the engine spawns inherits it. */
export function engineOptions(argv: readonly string[], env: NodeJS.ProcessEnv): EngineOptions {
  const githubToken = env[GITHUB_TOKEN_ENV]
  delete env[GITHUB_TOKEN_ENV]
  return { ...engineArgs(argv), ...(githubToken ? { githubToken } : {}) }
}
