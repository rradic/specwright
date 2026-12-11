# TASK

Implement the ticket below on branch `{{BRANCH}}`. Work on this ticket only. Its `## Touches`
only schedules it beside other tickets: build whatever its acceptance criteria need, server
included when a rule must hold for every client, and name in the commit any slice outside Touches.

<ticket>

{{ISSUE}}

</ticket>

It is a sub-issue of this spec, which you need for context but must not implement beyond the ticket:

<spec>

{{SPEC}}

</spec>

The commits already on `{{BRANCH}}` past `{{BASE}}`, newest first:

!`out=$(git log {{BASE}}..HEAD --stat --format='%h %s%n%b' 2>&1); echo "${out:-(none: a fresh start)}"`

Any commits there are an earlier attempt: an earlier iteration of this run (each starts with a
fresh context), or a run the orchestrator stopped, not a review. Check what they did against the
ticket and continue from there.

# CONTEXT

This is Specwright, a desktop IDE for spec-driven development, as a pnpm monorepo:
`packages/core` (the domain, pure TypeScript), `packages/engine` (the build loop and the
trackers, Node) and `apps/desktop` (Electron main, preload and a React renderer). A ticket often
spans core and one of the other two. Read, in this order, only what the ticket touches:

1. `GLOSSARY.md` for the domain vocabulary, `docs/brief.md` for the product, and the ADRs under
   `docs/adr/` that the ticket or spec cites.
2. `CODING_STANDARDS.md`: the judgement calls review holds every diff to (boundaries, screens).
3. The nearest existing feature that does what yours does: its module in `packages/core/src/`,
   its engine part, its renderer feature under `apps/desktop/src/renderer/`, and their tests.
   Follow its shape.

# RULES THAT ARE EASY TO MISS

{{RULES}}

- **The ticket's "`pnpm check && pnpm test` green"** means `pnpm check` and your test scope below.
  The full suite runs once, at the end of the lane.

# HOW TO BUILD IT: test-first, in vertical slices

One slice at a time: write exactly one failing test at a public seam (RED), write the least code
that passes it (GREEN), repeat. Expected values come from an independent source (the spec, a
worked example), never recomputed the way the code computes them. Test behaviour through public
interfaces; don't mock internal collaborators or verify through a side channel.

Pick the innermost seam that can prove the behaviour:

1. **Unit, the default.** Pure rules in `packages/core`, view logic in the renderer feature's
   `*.test.tsx` (Vitest, jsdom, Testing Library).
2. **Against a real git repo** in a temp folder, for engine behaviour git decides (branches,
   merges, worktrees), and against a stubbed `fetch` for the GitHub tracker.
3. **Never Electron.** No gate launches it: test what `main/` and `preload/` wire through the
   functions they call, not by starting the app.

Fewer, sharper tests. Don't refactor for cleanliness; review does that.

# FEEDBACK LOOPS

Your test scope is the test files you changed or added, plus every test of a module whose
exports you changed (grep for its import):

```bash
pnpm exec vitest run <file>.test.ts [packages/core] 2>&1 | tail -30
```

Before your final commit, run the test command above and `pnpm check` once each, capped, in the
foreground, and make them pass. Commit before you signal you are done: whatever is uncommitted
when you stop is committed for you, unchecked.

Every byte a command prints is re-sent on every later turn:

- Cap every check with `2>&1 | tail -30`.
- Read parts of files (`sed -n '40,80p'`, anchored `grep -nE`), never a whole large file.
- Scope every `git diff` and `git log` to a path, `--stat` or `-n`.
- On failure, fix the first error and re-run.

# COMMIT

Make focused commits. Each message states what the commit does and why, names the ticket
(`#<number>`), and notes any decision a reviewer should know.

# WHEN DONE

When the acceptance criteria are met and the tree is green, output <promise>COMPLETE</promise>.

If you can't finish (an open decision, a contradiction, an unlisted blocker), commit what is green,
end your last commit message with a `Remaining:` section, then output <promise>BLOCKED</promise>
followed by one short paragraph saying what is missing and what decision would unblock it. The
orchestrator posts that paragraph on the ticket.
