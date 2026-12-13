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

{{COMMITS}}

Any commits there are an earlier attempt: an earlier iteration of this run (each starts with a
fresh context), or a run the orchestrator stopped, not a review. Check what they did against the
ticket and continue from there.

# CONTEXT

Read, in this order, only what the ticket touches:

1. The glossary, `{{GLOSSARY}}`, for the domain vocabulary, and the decision records under
   `{{ADR}}` that the ticket or spec cites. Either may be missing; then skip it.
2. The repo's agent instructions (`CLAUDE.md`, `AGENTS.md`) and any coding standards they point
   to: the judgement calls review holds every diff to.
3. The nearest existing feature that does what yours does, and its tests. Follow its shape.

{{KNOWLEDGE}}

# RULES THAT ARE EASY TO MISS

{{RULES}}

- **The ticket's "checks green"** means the merge gate below and your test scope. The lane-end
  gate runs once, at the end of the lane.

# HOW TO BUILD IT: test-first, in vertical slices

One slice at a time: write exactly one failing test at a public seam (RED), write the least code
that passes it (GREEN), repeat. Expected values come from an independent source (the spec, a
worked example), never recomputed the way the code computes them. Test behaviour through public
interfaces; don't mock internal collaborators or verify through a side channel.

Pick the innermost seam that can prove the behaviour:

1. **Unit, the default.** Pure rules, tested through the module's exports.
2. **Against the real thing in a temp folder** (a git repo, files on disk) for behaviour that
   lives there; stub only the network boundary.

Fewer, sharper tests. Don't refactor for cleanliness; review does that.

# FEEDBACK LOOPS

The merge gate, run after your work merges into `{{BASE}}`:

{{MERGE_GATE}}

The lane-end gate, run once before the lane's pull request:

{{LANE_END_GATE}}

Your test scope is the test files you changed or added, plus every test of a module whose
exports you changed. Run them with the project's test runner, scoped to those files.

Before your final commit, run the merge gate and your test scope once each, in the foreground,
and make them pass. Commit before you signal you are done: whatever is uncommitted when you stop
is committed for you, unchecked.

Every byte a command prints is re-sent on every later turn:

- Cap every check's output (`2>&1 | tail -30`).
- Read parts of files, never a whole large file.
- Scope every `git diff` and `git log` to a path, `--stat` or `-n`.
- On failure, fix the first error and re-run.

# COMMIT

Make focused commits. Each message states what the commit does and why, names the ticket, and
notes any decision a reviewer should know. Commit under the git identity already configured; end
every commit message with this trailer:

Co-Authored-By: Claude <noreply@anthropic.com>

# WHEN DONE

When the acceptance criteria are met and the tree is green, output <promise>COMPLETE</promise>.

If you can't finish (an open decision, a contradiction, an unlisted blocker), commit what is green,
end your last commit message with a `Remaining:` section, then output <promise>BLOCKED</promise>
followed by one short paragraph saying what is missing and what decision would unblock it. The
orchestrator posts that paragraph on the ticket.
