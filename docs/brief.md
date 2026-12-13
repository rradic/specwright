# Specwright: implementation brief

A desktop IDE for spec-driven development around Claude Code (or another agent). It supersedes `Specwright-implementacija.md`, folding in the decisions from the grilling session of 2026-12-11. Vocabulary: `GLOSSARY.md`. Decisions with a trade-off: `docs/adr/`.

- Design (10 screens, clickable prototype): https://claude.ai/artifact/WXm6RJajpkngfZuDbGWJtU. Its texts are Serbian; the product ships in English (see UI).
- "Specwright" is a working name.

## 1. Goal

One place for the whole path from idea to merge:

1. **Grill** (`/grill-with-docs`): Q&A in rounds; ADRs and glossary terms come out of it.
2. **Spec** (`/to-spec`).
3. **Tickets** (`/to-tickets`): the spec cut into vertical slices; the user confirms the list and blockers, then they are published.
4. **Build**: agents build ready tickets in rounds, in the background, onto the spec's lane.
5. **Merge**: the lane goes to the main branch. A human merges, outside Specwright's own code (§8).

The IDE does not replace the agent: it is the control panel, editor and chat around it. **Nothing requires a terminal** (ADR 0003): every step SchInternal's sandcastle asks a person to type is a button.

## 2. How Specwright itself is built

The same way as SchInternal-monorepo: `.sandcastle/` (ported from SchInternal: one spec per lane, graph priority, no Postgres or migrations; see `docs/agents/sandcastle.md`), `docs/agents/`, specs and tickets as GitHub issues in `rradic/specwright` (sub-issues, native blocked-by). Base branch: `main`.

- Layout: `packages/core` (domain: frontier, priority, round, ticket state; pure TS), `packages/engine` (the build loop, trackers), `apps/desktop` (Electron main + preload + React renderer).
- Gates run in the Docker sandbox and **never launch Electron**: logic lives in Node-testable packages, the Electron shell stays thin, renderer tests use Vitest + jsdom + Testing Library. Electron e2e (`playwright._electron`) runs by hand on the host, outside the gate.
- A hand-made skeleton comes first (pnpm workspace, TypeScript strict, Vitest, `pnpm check`, build, Dockerfile without Postgres), so the first lane's preflight has something to pass. The first spec (the Electron shell) is built by sandcastle.
- Everything in English: code, prompts, docs, specs, tickets, ADRs, glossary, UI.

## 3. Domain

See `GLOSSARY.md` for definitions. Relations and rules:

- **Project** = a folder/repo. Everything belongs to a project. Config: `.specwright/project.yaml`.
- **Source** per project: `local` or `github`. Independent of it, **PR** per project: `github` or `none`.
- **Spec → Ticket**: parent/child (GitHub sub-issue; local `parent`).
- **Ticket → Ticket**, **Spec → Spec**: blocked-by, a DAG.
- **Touches**: two tickets with a shared key never run in the same round _of one lane_; lanes don't see each other's Touches (they meet on the main branch). No Touches, or `shared`: runs alone.
- **Lane**: one spec, one branch `spec-<n>-<slug>`, one draft PR (ADR 0002). The slug is taken from the spec's title when the lane is created; the lane is found by its `spec-<n>-` prefix afterwards, and two matches refuse the run.
- **Ticket branch**: `issue-<n>`, cut from the lane tip; kept after a failure as the resume point.
- **Ownership** (GitHub): the assignee owns a ticket/spec, as in SchInternal (claim on start, skip others', refuse a lane someone else owns).

### Ticket states (derived)

| State            | Condition                                     | Colour           | Shape              |
| ---------------- | --------------------------------------------- | ---------------- | ------------------ |
| Blocked          | a blocker is not done                         | grey `#8A8A90`   | dashed circle      |
| Ready (frontier) | open + `ready-for-agent` + every blocker done | purple `#B69CFF` | ring               |
| In progress      | a worker is building it                       | yellow `#F2B45A` | half-filled circle |
| Failed           | open, and its last run did not land it        | red `#FF8A80`    | circle with ✕      |
| Done             | merged into the lane and closed               | green `#5CC98B`  | circle with ✓      |

A blocker is done when it is merged into the lane the dependent ticket is cut from, or closed and on the main branch (a ticket closed only on another lane is still in flight). A failed ticket keeps `ready-for-agent`, gets a comment with the reason and keeps its branch; actions: **Retry** (continue from the branch), **Start over** (delete `issue-<n>`).

Triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. The build takes only `ready-for-agent`. A human gives it by default.

### Local source format

One counter shared by specs and tickets, like GitHub issue numbers:

```
specs/0001-ticket-graph/spec.md                     # id: 1
specs/0001-ticket-graph/tickets/0002-dag-read.md    # id: 2
```

Frontmatter: `id`, `title`, `parent`, `status: open|closed`, `labels`, `blocked_by: [..]`. No `owner`: the local source has no claim and reports every item unowned. The title is the source of truth; the file's slug is taken from it at creation and never renamed. The body is the GitHub body without `## Parent` and `## Blocked by` (the frontmatter is the only source of relations). Comments append under `## Log`, always the last section, one `### <ISO time> · <author>` entry each; the body given to an agent leaves the log out.

- **Reading**: definitions (files, titles, bodies, labels, blockers) come from the project's working tree; status is overlaid: an item is closed if it is closed in the working tree or on its spec's lane tip. A blocker in another spec is done only when closed on the base branch.
- **Writing**: edits from the IDE land in the working tree uncommitted; the user commits them. The engine commits only on the lane, in its own worktree.
- **Numbers**: the next number is one past the highest in the working tree and on every local branch. Two items with one number (two branches merged) are a diagnostic and are both left out of builds until **Renumber** gives one a new number and rewrites references to it.
- **Diagnostics**: a malformed file, an unknown key (kept on rewrite), a missing parent (orphan, never built), an unknown blocker (counts as not done), a `blocked_by` cycle (each member stays Blocked), an `id` that differs from the file name (the `id` wins) never stop a read; each is reported with its file and reason.
- A ticket is closed by a commit **on the lane**, right after its merge into the lane.
- A spec is closed when its lane lands **on the local main branch**. Merged by hand, the spec stays open: the IDE (or the next run) notices `spec-<n>-*` is in it and offers to close it.

## 4. Build engine

One generic engine (ADR 0001), ported from SchInternal's `.sandcastle/main.ts`, **reduced for v1**.

- **Kept**: frontier and round (Touches, `shared`), implementer (`COMPLETE`/`BLOCKED`), review (hard/judgement/decision) with one fix pass, merge gate and lane-end gate, `--no-ff` merges, draft PR with the loop-written part (tickets, Decisions, Unverified, `Closes`), resume from a failed ticket's branch, an event stream, dry-run.
- **Left out of v1**: rechecker (decisions stay open until a human closes them), PR writer (no Summary/Evidence/Merge Danger), conflict resolver (a conflict fails the ticket; the next run cuts it again from the new lane tip), hooks for generated files and renumbering. SchInternal moves onto the engine only once these return.
- **Runs inside the IDE** in an Electron `utilityProcess`, started with a click; no CLI. Events go to the UI over IPC and to `events.jsonl` in the run's log folder (history, reattach). Quitting the IDE during a run asks: Stop / Keep in background (tray).
- **Trackers**: `local` and `github`. GitHub is REST only, called directly (no `gh`; SchInternal found GraphQL times out).
- **Sandbox**: `docker` or `podman` (`@ai-hero/sandcastle` has both). No build without a sandbox.
- **Roles**: `agents.<role>: { agent, model }` for implementer, reviewer, fixer (and resolver, rechecker, writer when they return). Defaults: Opus everywhere, Sonnet for the fixer. A "second opinion" is a different agent on the reviewer role.
- **Prompts** ship with the engine; a project's `.specwright/` overrides per file (`prompts/<role>.md`, `rules.md`, `Dockerfile`; ADR 0004). Run logs go to `.specwright/logs/spec-<n>/<runId>/` (gitignored).
- **Run and round**: a run plays rounds on one lane until nothing is ready or the cap is hit. At most one run per lane; different lanes run side by side. No round queue: a Build button on a lane with a live run is disabled and says why.

### Round algorithm

```
frontier = tickets: open && ready-for-agent && every blocker done && owner is me or none
order frontier by: longest chain of dependents behind it, then tickets it blocks (transitively), then number   (ADR 0005)
round = []
for t in frontier:
    if round[0] runs alone:            t waits: "#a runs alone"
    elif |round| == max_parallel:       t waits: "parallel limit reached"
    elif t runs alone and round != []:  t waits: "runs alone"
    elif t.touches ∩ touches(round):    t waits: "touches k (#a)"
    else round.push(t)
others wait with their reason: "blocked by #a, #b", "not ready-for-agent", "owned by X"
```

The dry-run returns: goes now (with why, including the priority reason, e.g. "before #12: unblocks 4, chain of 3"), waits (with why), free slots and why a slot is empty. The same output feeds the Build dialog and the round view.

### Human attention

- **Decisions**: review findings of severity `decision` not yet closed. "N decisions waiting" in the top bar counts these.
- **Unverified notes**: `Unverified:` sections of the lane's commits, a separate list ("confirm before merging").

## 5. Freshness

| Change comes from                           | Shows in the IDE                                                                                               |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| The user in the IDE                         | Optimistically: the UI changes at once, the write follows; a failed write rolls back with a notice saying why. |
| The engine during a run                     | At once, through run events.                                                                                   |
| Someone else on github.com                  | Pulled on window focus, and every 15–30 s while visible, with ETags.                                           |
| A local-source file changed outside the IDE | At once, through a file watcher.                                                                               |

Editing a spec/ticket body checks `updated_at` (on the local source, a hash of the file's content taken at read) before writing; if it changed meanwhile, show the diff and offer Overwrite / Load theirs.

## 6. Merging a lane

Specwright never merges a lane itself.

- **GitHub**: "Open PR on GitHub"; the merge happens there, and the IDE picks it up on its next pull.
- **Local**: "Merge with agent" (a chat session with the task prepared: `git merge --no-ff` with `pr-body.md` as message, then close the spec) or "Open terminal" with the command pre-filled.
- Disabled, with the reason, while tickets are open, decisions are open or the lane-end gate is red. Unverified notes only warn.
- With `pr: none`, the loop writes the PR body to `.specwright/logs/spec-<n>/<runId>/pr-body.md`.

## 7. Screens

As in the design, with these changes:

- Top bar: project picker (folder · path · source), tabs, "N decisions waiting", Commands ⌘P, agent picker, avatar.
- The design's "Sandcastle" screen and button are named **Build** ("Build spec 7…").
- **Graph** and **round view**: failed tickets offer Retry / Start over (not "Back to ready"); waiting reasons include the priority reason.
- **Kanban + lane/PR**: the lane panel lists Decisions and Unverified separately; the merge action follows §6.
- **Sessions**: a session belongs to a project or to none. A no-project session runs in `~/.specwright/scratch/`, sees only global skills and rules (`~/.claude/`), has no spec/ticket/ADR chips and no Build. "Make a project from this session" picks a folder, runs onboarding and moves the session, history included, into the project.
- **UI text** goes through per-locale JSON (`locales/en.json`); the key type is derived from `en.json`, so a missing key fails typecheck.

Screen details (artifact cards and Accept & save, session storage, UML, Library, command palette) are settled in each spec's own grilling.

## 8. Onboarding

Before asking, scan the repo: git remote, stack, `CLAUDE.md`, `.claude/skills/`, `docs/adr/`.

1. **Source**: local or GitHub; PR `github` or `none`; base branch proposed from `origin/HEAD` (or the current branch without a remote).
2. **Connect**, each a checkmark and a button:
   - GitHub (if chosen): OAuth device flow, or "Use existing gh login" (shown when `gh` is installed, refused without `repo`); the token goes to the OS keychain via `safeStorage`. Specwright ships one GitHub OAuth App client id (scopes `repo`, `read:org`), replaceable in Settings → Accounts. A 401 on any GitHub call marks the account "Reconnect needed".
   - Claude for builds: runs `claude setup-token` in the built-in terminal and captures the token into the keychain; or paste an API key. Chat uses the host's Claude Code login.
   - Docker or Podman running; the image built ("Build image", output in the terminal panel); rebuilt, after asking, when the project's `.specwright/Dockerfile` (or the engine's default) changes.
3. **Knowledge**: where ADRs and the glossary live; offer to create them.

Onboarding is a fixed form in the prototype's layout, not an agent grill (ADR 0006). Under "Skip, use defaults" (changed later in Settings): agents per role, parallel (4), skills and rules, who gives `ready-for-agent` (a human).

```yaml
source: github # local | github
pr: github # github | none
base: main
github:
  repo: owner/name
paths:
  specs: specs/
  adr: docs/adr/
  glossary: GLOSSARY.md
  knowledge: [docs/] # folders whose .md files are knowledge docs in the Library
sandbox: docker # docker | podman
build:
  max_parallel: 4
  max_rounds: 12
  lane: spec-{n}-{slug}
agents:
  implementer: { agent: claude-code, model: claude-opus-5-5 }
  reviewer: { agent: claude-code, model: claude-opus-5-5 }
  fixer: { agent: claude-code, model: claude-sonnet-5-5 }
touches:
  ignore: [] # append-only lists that must never be keys
triage:
  ready_by: human
```

Touches are checked when tickets are written or edited, as warnings, never blocks: no Touches or `shared` (runs alone), a key never seen before in the project (with the nearest known one), a key listed in `touches.ignore`.

## 9. Technology

| Layer      | Choice                                                                                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shell      | Electron + React (TypeScript)                                                                                                                                          |
| Engine     | `packages/engine` in an Electron `utilityProcess`, on `@ai-hero/sandcastle`                                                                                            |
| Chat agent | Claude Agent SDK (TypeScript) in the main process: structured events for tool-step cards, artifacts and diffs. Check the current SDK API before the first chat ticket. |
| Editor     | Monaco                                                                                                                                                                 |
| Terminal   | xterm.js + node-pty                                                                                                                                                    |
| Graph      | React Flow + ELK/dagre                                                                                                                                                 |
| UML        | code parser → JSON model → ELK → SVG (v0.4)                                                                                                                            |
| Git        | `simple-git` + worktrees                                                                                                                                               |
| GitHub     | REST, called directly, ETag caching                                                                                                                                    |
| Secrets    | OS keychain via Electron `safeStorage`                                                                                                                                 |
| App state  | SQLite (`node:sqlite`) in `~/.specwright/app.db`, owned by the engine; forward-only migrations (recent projects, windows; later sessions, cache, run index)            |
| i18n       | per-locale JSON, typed keys                                                                                                                                            |

## 10. Delivery

- **v0.1**: `core` + reduced `engine` (both trackers, priority, dry-run, events), tested headless.
- **v0.2**: Electron shell, project picker, onboarding.
- **v0.3**: Build screen driving the engine, Chat (Agent SDK), artifacts and diff, terminal; then Graph and Kanban with lane and PR.
- **v0.4**: Library, Sessions, command palette, UML; the engine's left-out parts, toward SchInternal parity.

## 11. Open

- Engine parity with SchInternal (resolver, rechecker, writer, hooks) and moving SchInternal onto it.
- More than one agent per run (Claude builds, Codex reviews): how the worker's terminal shows it.
- Product name, font and icon licences before a public release.
- Persistent ETag cache: an `http_cache` table in `app.db`, behind a `cache` port the GitHub tracker accepts, so a restart does not start cold. Not Redis: a desktop app must not need an outside service.
- Notarization, auto-update and Windows/Linux builds before a public release (v0.2 ships an ad-hoc signed macOS `.dmg`).
