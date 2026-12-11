# Sandcastle

`pnpm sandcastle` builds one spec's tickets AFK, in Docker sandboxes (`.sandcastle/main.ts`). It is how Specwright itself is built, ported from SchInternal-monorepo's loop. It is also the seed of the product's build engine (ADR 0001), which will replace it once `packages/engine` can.

## Run it

```sh
pnpm sandcastle --spec <n> --dry-run
```

Start with `--dry-run`. It prints every ticket's touch set, the planned first round with each ticket's priority, why every other ticket waits and which tickets lack a Touches section, and writes nothing. It needs only your `gh` login, not `.sandcastle/.env`. Drop the flag to run the lane.

- `--parallel <n>` (default 4) sets how many tickets run at once.
- `--rounds <n>` (default 12) caps the rounds.
- `--no-push` keeps everything local and opens no PR.

## Setup, once per dev

1. Copy `.sandcastle/.env.example` to `.sandcastle/.env` and fill in `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`). The file is gitignored. Agents get no GitHub token: the loop inlines every ticket and spec into their prompts.
2. Build the image: `pnpm exec sandcastle docker build-image`. Rebuild it when `.sandcastle/Dockerfile` or the pinned pnpm version changes.
3. Log in to `gh` on the host. The loop does every GitHub write as you.

Run it from the main checkout, not a `.claude/worktrees` worktree.

## Lanes

- **One spec, one lane** (ADR 0002). The lane is `spec-<n>-<slug>`, the slug taken from the spec's title when the lane is first made. Afterwards the loop finds the lane by its `spec-<n>-` prefix, locally or on origin, so renaming the spec keeps its lane; two branches with that prefix refuse the run.
- **The assignee owns a ticket** (`issue-tracker.md`). The loop skips tickets assigned to someone else, assigns you an unassigned ticket when it starts it, and never unassigns. It refuses a spec assigned to someone else, and a lane whose branch on origin someone else wrote last.
- **Lanes meet on main.** Each round rebases the lane on `origin/main`. Merge lane PRs one at a time, with a merge commit; another lane picks the change up on its next round.
- **A ticket blocked by another spec's ticket** waits until that ticket is on `main`. The loop closes a ticket when it merges into its lane, so it treats a closed blocker that is still only on another lane's branch (`origin/spec-*`, not yet on `origin/main`) as open.
- **Two lanes from one checkout** can run at once (`--spec 3` in one terminal, `--spec 6` in another). A run's start-up cleanup touches only its own lane's worktrees and branches.

## How it picks tickets

- The frontier comes from GitHub. The loop picks a sub-issue of the spec when it's open, labelled `ready-for-agent`, unassigned or assigned to you, and every native blocker is merged into the lane, or closed and not in flight on another lane.
- **Priority** (ADR 0005): ready tickets are taken critical path first: the longest chain of open tickets waiting behind a ticket, then how many open tickets wait behind it in all, then the ticket number. The dry-run and each round print it ("unblocks 4, chain of 3").
- Each round takes ready tickets in that order, up to `--parallel`, skipping any whose `## Touches` keys overlap a ticket already taken. Two tickets on one key never run in the same round: the second starts from a lane that already holds the first. A ticket with no Touches section, or with `shared`, runs alone.

  ```md
  ## Touches

  - `core:round`
  - `desktop:graph`
  ```

  The keys are `core:<module>` (a module under `packages/core/src/`), `engine:<area>` (a part of `packages/engine/src/`: `engine:github-tracker`, `engine:local-tracker`, `engine:run`), `desktop:<area>` (`desktop:main`, `desktop:preload`, or a renderer screen or component: `desktop:graph`, `desktop:onboarding`) and `shared` (anything wide: the workspace's tooling, the event schema, a cross-cutting refactor; runs alone). Any other unique key is fine for work that collides with nothing (`spike:agent-sdk`).

  Don't key the lists every feature appends to: each package's `src/index.ts`, the preload API's channel list, the renderer's router, `locales/en.json`. Keying them would make every ticket run alone; their conflicts are appends, and the resolver keeps both sides.

- A ticket that failed this run (blocked, failed, red gate) isn't dispatched again until the next run.
- To get a ticket picked, fix its label, assignee, blocking edges or Touches. Don't edit a prompt.

## What a run does

- One lane, one branch. `spec-<n>-<slug>` forks from `origin/main`. Each ticket gets its own sandbox and branch, `issue-<n>`, cut from the lane. The loop implements, reviews, fixes, rebases and merges it `--no-ff`.
- The merge gate is `pnpm check`, `pnpm build` and the test files the merge added or changed. A merge that fails it gets one fix pass and the gate again; the loop reverts it only if it is still red.
- The full suite runs once, at lane end, before the PR body: `pnpm check`, `pnpm build` and the full `pnpm test`, with one fix pass if it fails. If it is still red, the PR body opens with a warning. The run's last line names every ticket that didn't land, failed or still blocked.
- **No gate launches Electron.** The sandbox sets `ELECTRON_SKIP_BINARY_DOWNLOAD=1`; logic lives in `packages/core` and `packages/engine`, tested in Node, and renderer tests run in jsdom. Electron e2e runs by hand on the host.
- Before claiming anything, the loop checks that the lane passes `pnpm check` and `pnpm build` on `origin/main`, so a red base fails the run instead of failing every ticket. It checks again after every later round's rebase onto `origin/main` that brought something in.
- GitHub writes happen on the host. On merge the loop comments on the ticket and closes it. It keeps a draft PR to `main` whose body lists the merged tickets, and `Closes #<spec>` once every sub-issue is closed, so the spec closes with the PR. At lane end a writer agent (`pr-prompt.md`) writes the body's Summary, Evidence and Merge Danger. Before that, a read-only agent (`recheck-prompt.md`) checks every review's decision against the finished lane; one a later ticket settled moves to a one-line "Settled later on the lane" list. The loop appends the spec link, the decisions still open, every commit's `Unverified:` note (`rules.md`), the ticket list and the `Closes` line below it. The body is also saved to the run's log folder as `pr-body.md`. A failed ticket gets a comment saying why and keeps its assignee. Merge the PR with a merge commit.
- A review is one agent on two axes, Standards and Spec, each with its own checklist in `review-prompt.md`. It ends with a `<review>` JSON block the loop validates; a missing or malformed block resumes its session with the error, twice, then fails the ticket rather than passing it unreviewed. Each finding is **hard** (the fix pass acts), **judgement** (the fix pass acts only where clearly better) or **decision**: two sources disagree, or an earlier pass declined it with a reason under `Not changed:`. No pass fixes a decision. Every review's decisions go in the PR body under "Needs your decision", grouped by ticket; the loop keeps them in `.sandcastle/logs/spec-<n>/decisions.json`, so a resumed run keeps an earlier run's.
- The implementer ends `COMPLETE` or `BLOCKED`. A blocked ticket gets the implementer's reason as a comment. Running out of iterations fails it too, so half a ticket never merges.
- A rebase or merge that stops on conflicts goes to one resolver agent (`resolve-prompt.md`). It traces each side to its primary sources, resolves every hunk keeping both intents where they fit, runs the checks and finishes the operation itself. Otherwise the loop aborts the operation and the ticket fails (or, on the lane, the run stops).
- A worktree with uncommitted changes is never force-removed. The loop commits an agent's leftovers to its branch, or keeps the worktree and logs its path.
- A failed ticket's branch is its resume point. The loop keeps `issue-<n>`, and the next run continues on it. Delete the branch to start the ticket over.
- A cancelled run (Ctrl-C) loses at most what it was doing. The next run commits a ticket worktree's uncommitted work to its branch for the implementer to check, drops anything uncommitted on the lane, and deletes ticket branches already merged. A cancel in the middle of a rebase leaves its worktree detached in it: remove that worktree (`git worktree remove --force <path>`) before the next run.
- Every sandbox shares one pnpm store at `~/.cache/sandcastle/pnpm-store`.
- Each run logs to its own folder, `.sandcastle/logs/spec-<n>/<start time>/`: `console.log` (everything the loop printed, timestamped), one `<agent>.log` per agent run, and `pr-body.md`. `console.log` names each run's session transcript (`~/.claude/projects/…/<session>.jsonl`), which has every tool call.

The prompts are in `.sandcastle/`: `implement-prompt.md`, `review-prompt.md`, `fix-prompt.md`, `resolve-prompt.md`, `recheck-prompt.md` and `pr-prompt.md`. Each carries its method inline, because the sandbox has no skills. The repo rules agents miss (layout, boundaries, locale strings, secrets, the lockfile) live once in `rules.md`, injected into the implement and fix prompts as `{{RULES}}`. Review holds every diff to the root `CODING_STANDARDS.md`.
