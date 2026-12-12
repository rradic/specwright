/**
 * The frontier's "done" set as seen from one spec's lane (ADR 0002): the spec's own items count when
 * they read closed (in the working tree or on the lane); any other item counts only when it is
 * closed on the base branch. Pure: the caller supplies the two git-read sets.
 */
export interface LaneDoneInput {
  /** The spec's own items with their state as seen from its lane. */
  readonly own: readonly { readonly number: number; readonly open: boolean }[]
  /** The numbers of known items closed on the base branch. */
  readonly closedOnBase: ReadonlySet<number>
}

export function laneDone({ own, closedOnBase }: LaneDoneInput): Set<number> {
  const mine = new Set(own.map((i) => i.number))
  const done = new Set(own.filter((i) => !i.open).map((i) => i.number))
  for (const n of closedOnBase) if (!mine.has(n)) done.add(n)
  return done
}
