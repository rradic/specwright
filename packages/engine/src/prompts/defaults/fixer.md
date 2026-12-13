# TASK

The findings below concern branch `{{BRANCH}}`. Resolve the **actionable** ones: findings marked
**hard** (standards violations; missing, partial or wrong requirements) and failing checks. Apply
a **judgement** finding only where the fix is clearly better.

<findings>

{{FINDINGS}}

</findings>

The work the findings concern. Use it to settle what a requirement finding asks for; change only
what the findings need.

<ticket>

{{ISSUE}}

</ticket>

<spec>

{{SPEC}}

</spec>

The branch's commits since `{{BASE}}`, newest first. Each iteration of this pass starts with a
fresh context: an earlier one may already have fixed some findings, so check before redoing one.

{{COMMITS}}

{{KNOWLEDGE}}

# HOW TO FIX

- A behavioural gap: write a failing test at the public seam that pins the right behaviour, then
  make it pass.
- A standards finding: refactor, and let the existing tests prove nothing changed.
- A failing check: fix the first error, re-run, repeat.
- A finding marked **decision** is the human's to settle: change no code for it.
- A false positive, an out-of-scope finding, or one that would remove behaviour the ticket's
  acceptance criteria name is not actionable: change no code for it and say why in the commit,
  under `Not changed:`, so later reviews see it.
- A test that fails only under load is a bug until 5 runs and a root cause show it is flaky.

Follow the repo's coding standards and these rules:

{{RULES}}

# FEEDBACK LOOPS

The merge gate:

{{MERGE_GATE}}

The lane-end gate:

{{LANE_END_GATE}}

Cap all output with `2>&1 | tail -30`. Your test scope is the test files covering what you fix,
run with the project's test runner; the lane-end gate runs once, at the lane's end, and gets its own fix pass. Before
committing, run your test scope and the gate the findings came from (the merge gate unless they
name the lane-end gate) once each, in the foreground, and make them pass. Commit before you signal you are done: whatever is uncommitted when you stop is committed
for you, unchecked. If you change a dependency, commit its lockfile.

# COMMIT

Commit on `{{BRANCH}}` with a message naming the findings you addressed, under the git identity
already configured, ending with this trailer:

Co-Authored-By: Claude <noreply@anthropic.com>

When the actionable findings are resolved and the tree is green, output <promise>COMPLETE</promise>.
