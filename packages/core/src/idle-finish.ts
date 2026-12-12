/**
 * Why a run stops when a round has nothing to go (spec #19): `done` when no ticket is left waiting
 * and none failed this run, `nothing-ready` when something still waits or failed.
 */
export function idleFinish({ waiting, failed }: { readonly waiting: number; readonly failed: number }): "done" | "nothing-ready" {
  return waiting > 0 || failed > 0 ? "nothing-ready" : "done"
}
