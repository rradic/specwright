/**
 * Touches warnings for a ticket being written or edited (brief §8, spec #1, ticket #8): warnings
 * only, never blocks. Pure: plain data in, plain data out.
 */
import { SHARED, type Ticket } from "./ticket.js"

/** Why a ticket's Touches may schedule badly. */
export type TouchesWarningKind = "runs-alone" | "new-key" | "ignored-key"

/** One warning: structured for screens, with a one-line sentence for people. */
export interface TouchesWarning {
  readonly kind: TouchesWarningKind
  /** The key warned about; `undefined` for a ticket with no Touches. */
  readonly key: string | undefined
  /** For a new key, the nearest known key when one is close. */
  readonly suggestion: string | undefined
  readonly message: string
}

/** What the check compares against: the project's tickets and its `touches.ignore` list. */
export interface TouchesProject {
  readonly tickets: readonly Pick<Ticket, "number" | "touches">[]
  /** Append-only lists that must never be keys (`touches.ignore`). */
  readonly ignore: readonly string[]
}

/**
 * The warnings for a ticket's Touches: no Touches or `shared` (it runs alone), a key on the ignore
 * list, a key no other ticket in the project uses (with the nearest known key, when close). The
 * ticket itself, matched by number, is left out of the known keys; a new ticket has no number yet.
 */
export function checkTouches(
  ticket: { readonly number: number | undefined; readonly touches: Ticket["touches"] },
  project: TouchesProject
): TouchesWarning[] {
  const alone = (key: string | undefined, label: string): TouchesWarning => ({
    kind: "runs-alone",
    key,
    suggestion: undefined,
    message: `${label}: this ticket runs alone, with nothing beside it in its round.`
  })
  if (ticket.touches === undefined) return [alone(undefined, "No Touches")]

  const ignored = new Set(project.ignore.map((k) => k.toLowerCase()))
  const known = new Set(project.tickets.filter((t) => t.number !== ticket.number).flatMap((t) => [...(t.touches ?? [])]))
  known.delete(SHARED)
  for (const key of ignored) known.delete(key)
  const warnings: TouchesWarning[] = ticket.touches.has(SHARED) ? [alone(SHARED, "`shared`")] : []
  for (const key of ticket.touches) {
    if (key === SHARED) continue
    if (ignored.has(key)) {
      warnings.push({
        kind: "ignored-key",
        key,
        suggestion: undefined,
        message: `\`${key}\` is on the project's ignore list (an append-only list): it should not be a Touches key.`
      })
    } else if (!known.has(key)) {
      const suggestion = nearest(key, known)
      warnings.push({
        kind: "new-key",
        key,
        suggestion,
        message:
          suggestion === undefined
            ? `\`${key}\` is new in this project.`
            : `\`${key}\` is new in this project; did you mean \`${suggestion}\`?`
      })
    }
  }
  return warnings
}

/** The known key fewest edits from `key`, if within a quarter of its length (at least 1); ties go alphabetically. */
function nearest(key: string, known: ReadonlySet<string>): string | undefined {
  const limit = Math.max(1, Math.floor(key.length / 4))
  let best: { key: string; distance: number } | undefined
  for (const candidate of [...known].sort()) {
    const distance = editDistance(key, candidate)
    if (distance <= limit && (best === undefined || distance < best.distance)) best = { key: candidate, distance }
  }
  return best?.key
}

/** Levenshtein distance: the fewest single-character inserts, deletes or substitutions. */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) {
      const substitute = (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1)
      current.push(Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, substitute))
    }
    previous = current
  }
  return previous[b.length] ?? 0
}
