/**
 * Whether a run ends before playing a round, and why (spec #19). With no ticket going: `done` when
 * none waits and none failed this run, else `nothing-ready`. With tickets going past `maxRounds`:
 * `round-cap`. Otherwise `undefined`: play the round.
 */
export function idleFinish({
  going,
  round,
  maxRounds,
  waiting,
  failed
}: {
  readonly going: number
  readonly round: number
  readonly maxRounds: number
  readonly waiting: number
  readonly failed: number
}): "done" | "nothing-ready" | "round-cap" | undefined {
  if (going === 0) return waiting > 0 || failed > 0 ? "nothing-ready" : "done"
  return round > maxRounds ? "round-cap" : undefined
}
