# TASK

A git **{{OPERATION}}** in this worktree stopped on conflicts. Resolve them and finish the
operation.

The work behind this branch, the primary source for its side of every conflict:

<sources>

{{SOURCES}}

</sources>

# HOW

1. **See the current state.** `git status` lists the unmerged paths. Read the history of each
   conflicting file on both sides (`git log --format='%h %s%n%b' -n 5 <side> -- <file>`), then the
   conflicted hunks themselves (`sed -n` the region, never the whole diff).

2. **Find the primary sources** for each conflict. Understand why each change was made and what
   it meant to do: the commit messages and bodies, the ticket and spec above, and the ADR or
   `GLOSSARY.md` entry a commit names. You can't preserve an intent you haven't read.

3. **Resolve each hunk.** Preserve both intents where they are compatible. Where they are not,
   pick the side that matches this operation's goal (landing the work above on its base) and
   say what you dropped and why in the commit. Invent no new behaviour to hide a clash: nothing
   in the result should be on neither side. A side that deliberately removed or rewrote
   something keeps the removal; re-adding it undoes a fix. Always resolve; never `--abort`.

4. **Run the checks** and fix what the resolution broke: `pnpm fix 2>&1 | tail -30`,
   then `pnpm check`, then the tests covering the conflicted files
   (`pnpm exec vitest run <file>`). Run them in the foreground and read the exit code. In
   the middle of a multi-commit rebase a later commit may be what makes the tree compile: then
   check once the rebase completes, and commit any fix on top.

5. **Finish the operation.** `git add` everything, then `{{CONTINUE}}`. Keep git's prepared
   message: the orchestrator reads it. In a rebase, repeat steps 1 to 5 each time it stops,
   until every commit is applied.

# THIS REPO

- **Append-only lists** (the exports in each package's `src/index.ts`, the IPC channels in the
  preload API, the screens in the renderer's router, the keys in `locales/en.json`): keep both
  sides' entries.
- **`pnpm-lock.yaml`**: take either side, run `pnpm install`, and add the result.

Leave the worktree with no unmerged paths and no rebase or merge in progress, then output
<promise>COMPLETE</promise>.
