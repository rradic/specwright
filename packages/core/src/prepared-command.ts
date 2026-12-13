/**
 * Commands Specwright prepares for the terminal (spec #50, ticket #68): typed on a new shell's
 * input line, never run (Actions 2, 3).
 */

/**
 * What the `lane-conflict` banner's "Open terminal" prepares in the project's root: the merge of the
 * base into the lane that failed, as `git merge-tree` shows it (each conflicted file and why),
 * without touching a worktree, the index or a branch.
 */
export function laneConflictCommand(lane: string, base: string): string {
  return `git merge-tree --write-tree --name-only ${shellWord(lane)} ${shellWord(base)}`
}

/** A word the shell reads as itself: as is when plain, else single-quoted. */
function shellWord(word: string): string {
  return /^[\w./@+-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`
}
