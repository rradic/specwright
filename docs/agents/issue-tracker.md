# Issue tracker: GitHub

Specs and tickets for building this repo live as GitHub issues in `rradic/specwright`, and nowhere else. Don't write them to `.scratch/` or any other file, and don't point an issue at a local file: an issue's body is the whole spec or ticket. Use the `gh` CLI for all operations.

## Specs and tickets

Every issue is one of two kinds. Its label and title show which.

| Kind                                                                   | Label    | Title                                                          | Triage label                                    |
| ---------------------------------------------------------------------- | -------- | -------------------------------------------------------------- | ----------------------------------------------- |
| **Spec**: the problem, the solution and the decisions for one feature. | `spec`   | `Spec: <feature>`, e.g. `Spec: Ticket graph`                   | none; a spec is never `ready-for-agent`         |
| **Ticket**: one slice of a spec, buildable and testable on its own.    | `ticket` | `<feature> NN: <slice>`, e.g. `Ticket graph 01: Read-only DAG` | one of the triage labels (`ready-for-agent`, …) |

A ticket's body has `## Parent` (`#<spec>`) at the top, then `## What to build`, `## Acceptance criteria`, `## Touches`, and `## Blocked by` at the end, listing the blocking issues (or "None. Can start immediately."). Cite ADRs by number (`ADR 0014`) and use `GLOSSARY.md` terms. Check each acceptance criterion against `CODING_STANDARDS.md`; one that breaks a rule on purpose names the rule and says why ("two filled buttons, an exception to Screens 3: …"), so review takes it as settled.

In an expand–contract series, scope each migrate ticket's criteria to its own area ("the graph screen reads the new event shape"). Only the contract ticket claims the old form is gone everywhere ("nothing reads the old shape"): a migrate ticket can't meet that while code shared with other slices still reads it.

`## Touches` lists, one backticked key per bullet, the slices the ticket edits, so sandcastle never builds two tickets on the same slice in one round (`sandcastle.md` has the keys): `core:<module>`, `engine:<area>`, `desktop:<area>`, or `shared` for anything wide. Leave out the lists every feature appends to (package `index.ts` exports, the preload channel list, the router, `locales/en.json`). A ticket without the section runs alone. Touches only schedules: list every slice the criteria need, core included when the ticket adds or changes a rule.

Relations are GitHub's own, not just text in the body:

- **Each ticket is a sub-issue of its spec.**
- **Each blocker is a native "blocked by" dependency**, between tickets, or between specs when a whole feature waits on another. The `## Blocked by` section mirrors these for readers. Keep the two in sync; the native dependency wins.

A ticket can start when every issue blocking it is closed. Close a ticket when its work is merged (sandcastle closes it on merge into its lane), and close a spec when all its sub-issues are closed (a lane PR does it with `Closes #<spec>`).

`gh api` fills `{owner}` and `{repo}` from the clone. Links take the issue's **id**, not its number: `gh api repos/{owner}/{repo}/issues/<n> --jq .id`.

```sh
# Spec, then its tickets
gh issue create --title "Spec: Ticket graph" --label spec --assignee @me --body-file spec.md
gh issue create --title "Ticket graph 01: Read-only DAG" --label ticket --label ready-for-agent --assignee @me --body-file 01.md

# Ticket <t> under spec <s>
gh api -X POST repos/{owner}/{repo}/issues/<s>/sub_issues -F sub_issue_id=$(gh api repos/{owner}/{repo}/issues/<t> --jq .id)

# <n> is blocked by <b>; list and remove
gh api -X POST repos/{owner}/{repo}/issues/<n>/dependencies/blocked_by -F issue_id=$(gh api repos/{owner}/{repo}/issues/<b> --jq .id)
gh api repos/{owner}/{repo}/issues/<n>/dependencies/blocked_by --jq '.[].number'
gh api -X DELETE repos/{owner}/{repo}/issues/<n>/dependencies/blocked_by/<id of b>

# A spec's tickets
gh api repos/{owner}/{repo}/issues/<s>/sub_issues --jq '.[] | "#\(.number) \(.state) \(.title)"'
```

## Conventions

- **Create an issue**: `gh issue create --title "..." --body "..." --assignee @me`. Use a heredoc for multi-line bodies. **Always pass `--assignee @me`**: every spec and ticket is assigned to whoever creates it (see "Ownership" below).
- **Read an issue**: `gh issue view <number> --comments`, filtering comments by `jq` and also fetching labels.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: `gh issue close <number> --comment "..."`

- **List my issues**: add `--assignee @me` to the list command above.

Infer the repo from `git remote -v` — `gh` does this automatically when run inside a clone.

## Ownership

The assignee on an issue is its **owner**: the dev who created the spec or ticket, and whose agents work it. Sandcastle skips tickets assigned to someone else, assigns you an unassigned ticket it starts, and never unassigns; it refuses to run a spec assigned to someone else (`sandcastle.md`). So:

- Set `--assignee @me` on every `gh issue create`, specs and tickets alike, including tickets broken out of someone else's spec by your session.
- Don't add or remove assignees on an existing issue unless the user asks. Handing a ticket to another dev means reassigning it explicitly (`gh issue edit <n> --add-assignee <login> --remove-assignee @me`).

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests; `/triage` reads this flag.)_

When set to `yes`, PRs run through the same labels and states as issues, using the `gh pr` equivalents:

- **Read a PR**: `gh pr view <number> --comments` and `gh pr diff <number>` for the diff.
- **List external PRs for triage**: `gh pr list --state open --json number,title,body,labels,author,authorAssociation,comments` then keep only `authorAssociation` of `CONTRIBUTOR`, `FIRST_TIME_CONTRIBUTOR`, or `NONE` (drop `OWNER`/`MEMBER`/`COLLABORATOR`).
- **Comment / label / close**: `gh pr comment`, `gh pr edit --add-label`/`--remove-label`, `gh pr close`.

GitHub shares one number space across issues and PRs, so a bare `#42` may be either — resolve with `gh pr view 42` and fall back to `gh issue view 42`.

## When a skill says "publish to the issue tracker"

Create a GitHub issue: a spec or a ticket, as above, with its sub-issue and blocked-by links. When a skill would write a spec or ticket file locally, publish it as an issue instead.

## When a skill says "fetch the relevant ticket"

Run `gh issue view <number> --comments`.
