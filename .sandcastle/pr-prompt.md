# TASK

Write the body of the pull request that takes branch `{{BRANCH}}` into main. **Read only**: change
no file and make no commit. Your value is a body a reviewer can approve from in two minutes.

- Diff: `git diff {{BASE}}...HEAD`. Start with `--stat`, then read only the hunks you need.
- Commits: `git log {{BASE}}..HEAD --oneline`. Each merged ticket is one `Merge issue-<n>` commit.

The tickets merged into the branch:

{{TICKETS}}

Their spec:

<spec>

{{SPEC}}

</spec>

Every ticket merge passed the merge gate (`pnpm check`, `pnpm build`, the tests it touched), and the lane ran the full `pnpm test` before you.

The loop adds the spec links, a warning if the full suite is red, the reviews' open decisions, the commits'
`Unverified:` notes, the ticket list, the `Closes #…` lines and the 🤖 footer below your body. Don't repeat them,
and add no footer or attribution line.

# THE BODY

Use exactly these sections. Skip preambles, keep prose brief, and use the domain words from
`GLOSSARY.md`.

```markdown
## Summary

<one or two visuals, each with the line of text it supports>

## Evidence

- **Before:** <what failed, or didn't exist, on main>
  **After:** <the test that now passes>

## Merge Danger

**Door:** <one-way or two-way>

<optional: why>

**Blast Radius:** <one word>

<optional: what could break, and for whom>
```

## Summary

Pick the smallest view that makes the change clear. One is usually enough; never more than three.

- **Pseudocode** for a rule or an algorithm (a decision, a conditional update, an overlap check).
- **A call tree** for runtime control flow: renderer → preload → IPC → engine → tracker.
- **A component tree** for UI structure, with the state and module boundaries that matter:
  `<GraphScreen> (apps/desktop/src/renderer/graph)`, then its children.
- **A shallow file tree** for what the lane added across `packages/core`, `packages/engine` and
  `apps/desktop`, one comment per line on what each owns.
- **Mermaid** for interaction or data flow between the person, the renderer, the main process,
  the engine, the sandbox and outside services (GitHub, Claude).
- **A `diff`** when the point is what changed in a shape that already existed: a call tree, a
  component tree, a file tree or a state flow, with `+` and `-` on the lines that changed.
- **The whole block** only when most of it is new and its exact shape matters (an IPC or event
  schema, the `project.yaml` shape).

Put each visual next to the short text it supports. Keep only the calls, files, props, states and
boundaries a reviewer needs.

## Evidence

The sandbox takes no screenshots, so the evidence is execution: the tests that pin the change.
For each important behaviour, name the test file and the case, and say in a line of pseudocode
what it does on main (fails, or the function doesn't exist) and on this branch (passes). Pick
the few tests that prove the spec's main promises; don't list every test.

## Merge Danger

- **Door.** Two-way when a revert puts everything back. One-way when it can't: a change to a
  stored format already in use (the local source's files, `events.jsonl`, the app's SQLite), anything
  written to a person's repo or an outside service (a GitHub issue, label or PR), or a change to
  `project.yaml`'s shape. A format change that only adds optional fields is still two-way.
- **Blast radius.** One word for how far a mistake reaches (`screen`, `feature`, `build`,
  `repo`, `github`, `everyone`), then the concrete ways it could break: which screens or engine
  steps changed, what a run could do to a person's repo or issues, what another lane would have
  to rebase over.

# OUTPUT

Print the body between the tags below, with nothing else inside them, then output
<promise>COMPLETE</promise>.

<pr-body>
…the body…
</pr-body>

<!-- Method from the `pr` skill in mattpocock-skills; its Summary visuals come from Dex Horthy's `show-me` (humanlayer). -->
