/** A line of a diff: kept in both, only in the new text, or only in the old. */
export interface DiffLine {
  readonly kind: "same" | "added" | "removed"
  readonly text: string
}

const linesOf = (text: string | null): string[] => {
  if (text === null || text === "") return []
  const lines = text.split("\n")
  if (lines.at(-1) === "") lines.pop()
  return lines
}

/** The line diff from `before` to `after` (`null`: no file), by longest common subsequence. */
export function lineDiff(before: string | null, after: string | null): DiffLine[] {
  const a = linesOf(before)
  const b = linesOf(after)
  // lcs[i][j]: the longest common subsequence of a[i..] and b[j..].
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const row = lcs[i] as number[]
      row[j] = a[i] === b[j] ? (lcs[i + 1]?.[j + 1] ?? 0) + 1 : Math.max(lcs[i + 1]?.[j] ?? 0, row[j + 1] ?? 0)
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] as string })
      i++
      j++
    } else if (i < a.length && (j === b.length || (lcs[i + 1]?.[j] ?? 0) >= (lcs[i]?.[j + 1] ?? 0))) {
      out.push({ kind: "removed", text: a[i] as string })
      i++
    } else {
      out.push({ kind: "added", text: b[j] as string })
      j++
    }
  }
  return out
}
