/** The flags main forks the engine process with, and their reading back from `process.argv`. */
export interface EngineArgs {
  readonly root: string
  readonly pollInterval: number
}

/** The arguments `utilityProcess.fork` passes the engine process. */
export const toEngineArgs = ({ root, pollInterval }: EngineArgs): string[] => [`--project=${root}`, `--poll-interval=${pollInterval}`]

/** Reads the flags wherever they sit in `argv`, so the runtime's own leading entries don't matter. */
export function engineArgs(argv: readonly string[]): EngineArgs {
  const flag = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
  const root = flag("project")
  const pollInterval = Number(flag("poll-interval"))
  if (root === undefined || !Number.isFinite(pollInterval))
    throw new Error(`The engine process needs --project and --poll-interval, got ${argv.join(" ")}.`)
  return { root, pollInterval }
}
