# Specs to grill

The specs after #1 (Planning core), in delivery order. Each section is the starting point for one `/grill-with-docs` session, which ends in `/to-spec` and `/to-tickets`: what is already decided (do not re-open it without reason), and the questions the grill still has to settle. Strike a section through, with its issue number, once its spec is published.

Already settled for every spec: `docs/brief.md`, `GLOSSARY.md`, `docs/adr/0001`–`0005`, `CODING_STANDARDS.md`.

---

## v0.1: headless core and engine

### ~~2. Local tracker~~ (#11)

`packages/engine`: specs and tickets read from and written to files in the repo.

**Decided**

- Layout `specs/NNNN-slug/spec.md` and `specs/NNNN-slug/tickets/NNNN-slug.md`; one counter shared by specs and tickets (brief §3).
- Frontmatter `id`, `parent`, `status`, `labels`, `blocked_by`, `owner`; body as on GitHub without `## Parent` / `## Blocked by`; loop comments under `## Log`.
- A ticket closes by a commit on the lane; a spec closes when its lane lands on the local main branch; a hand merge is noticed and the IDE offers to close (brief §3).
- File watcher: changes outside the IDE show at once (brief §5).

**To grill**

- The tracker interface both trackers implement (read spec, list tickets, blockers, close, comment, label, claim): which calls, sync or async, error shape.
- Who allocates the next number, and what happens when two branches both create `0012`.
- Frontmatter edge cases: a malformed file, an unknown key, a ticket whose `parent` doesn't exist, a cycle in `blocked_by`.
- "Done" for a blocker on the local source: closed on the main branch, or merged into this lane, read from which branch.
- Does `owner` mean anything with one dev on the local source (L4 said drop it, the brief keeps the field)?

### 3. GitHub tracker

`packages/engine`: the same interface over the GitHub REST API.

**Decided**

- REST only, called directly, no `gh` and no GraphQL (ADR 0003); ETag conditional requests.
- Sub-issues for spec → ticket, native blocked-by, assignee as owner (claim on start, skip others', refuse another's spec).
- Freshness: the engine reads fresh before every round; the IDE pulls on focus and every 15–30 s while visible; the user's writes are optimistic with rollback (brief §5).
- Editing a body checks `updated_at`; on conflict show the diff, Overwrite / Load theirs.

**To grill**

- Where the token comes from in a headless test and in the engine (the keychain is the desktop's): how the engine is handed it.
- Rate limits: what the engine does on a 403/429 mid-run.
- The cache: in memory only, or in the app's SQLite, and what survives a restart.
- Issues in other repos as blockers (SchInternal handles `repo#n`): support or reject.

### 4. Build engine (reduced)

`packages/engine`: the run loop, ported from `.sandcastle/main.ts` onto Planning core and the trackers.

**Decided**

- Kept: frontier and round, implementer (`COMPLETE`/`BLOCKED`), review (hard/judgement/decision) and one fix pass, merge gate and lane-end gate, `--no-ff` merges, draft PR with the loop's part, resume from a failed ticket's branch, dry-run, `events.jsonl`. Left out: rechecker, writer, resolver, hooks (brief §4).
- Lane `spec-<n>-<slug>`, found by prefix; ticket branch `issue-<n>`; one run per lane; no round queue (ADR 0002).
- Sandbox `docker` or `podman` via `@ai-hero/sandcastle`; roles `{ agent, model }`; default prompts ship with the engine, a project overrides per file (ADR 0004).
- Runs in an Electron `utilityProcess`; events over IPC and to `events.jsonl` (ADR 0003).
- `pr: github | none`; with `none`, `pr-body.md` in the run's log folder.

**To grill**

- The engine's API to its host: start, stop a run, stop a worker, send an instruction to a worker, and how a stopped run is resumed.
- How the engine runs headless for its own tests (no Electron): a test host, a fake sandbox, a fake agent.
- Gates per project: where `project.yaml` declares them, and the defaults when a repo has no `check` script.
- What a conflict does without the resolver, exactly: fail the ticket, keep the branch, and what the next run does with it.
- Where decisions live (SchInternal's `decisions.json` per lane) and how a human closes one.
- Worker output: the PTY stream per worker for the Build screen's terminal, separate from events.
- Notifications the engine raises (round done, ticket failed, new decision).

---

## v0.2: desktop shell, onboarding, Graph, Build

### 5. Desktop shell and project picker

`apps/desktop`: Electron main, preload, renderer frame.

**Decided**

- Electron + React + TypeScript; typed preload bridge; main only wires (CODING_STANDARDS, Boundaries).
- Top bar, activity bar (Chat, Graph, Kanban, Build, UML, Library, Sessions), status bar (brief §7); English UI through `locales/en.json` with typed keys.
- Tray: a run outlives a closed window; quitting with a live run asks Stop / Keep in background.
- Design tokens and fonts (brief §6 of the original; `Specwright-implementacija.md` §6).

**To grill**

- The renderer's state management and how it subscribes to engine events and tracker data.
- Tabs ("like Warp, coloured, `+`"): what a tab holds (a project? a screen?).
- Several projects open at once: one window or many; one engine per project?
- App state in SQLite at `~/.specwright/`: schema owner, migrations.
- Packaging and auto-update; signing on macOS.

### 6. Onboarding and connections

**Decided**

- Repo scan first (remote, stack, `CLAUDE.md`, `.claude/skills/`, `docs/adr/`); three steps: Source, Connect, Knowledge; the rest under Advanced (brief §8).
- GitHub by OAuth device flow, or import an existing `gh` login; Claude for builds by `claude setup-token` in the built-in terminal, or an API key; tokens in the keychain (ADR 0003).
- Docker or Podman check, "Build image", rebuild after asking when the Dockerfile changes.
- `project.yaml` shape (brief §8).

**To grill**

- The GitHub OAuth App: whose, which scopes, what the device-flow screen looks like.
- Capturing the token from `claude setup-token`: confirm its output format, and what to do when it changes.
- Re-onboarding: editing settings later, and a repo that already has `.specwright/project.yaml`.
- "Make a project from this session" (brief §7): where it enters onboarding.
- Creating ADR/glossary scaffolding: what files, what content.

### 7. Graph and round view

**Decided**

- DAG per spec: frontier highlighted, blocked dimmed, a dashed edge for an open blocker, Touches clash noted; states by shape and text (CODING_STANDARDS, Screens).
- Round view: goes now (with step and priority reason), waits (with reason), failed (Retry / Start over).
- React Flow + ELK/dagre.

**To grill**

- Editing from the graph: add/remove a blocker by dragging, change labels; optimistic writes.
- Several specs: one graph per spec, or cross-spec edges shown.
- Large specs: layout stability as tickets close.
- The "Build spec N…" dialog: exactly what it shows (it is the dry-run).

### 8. Build screen

**Decided**

- Left: workers by round (running / queued / done), Stop run. Centre: the selected worker's terminal in blocks, its steps, "Take over in chat", instruction to worker. Right: live run log, filters Agent/Git/Tests/Errors, export `.log` (brief §4, original §4 screen 9).
- The screen is a view of the event stream plus the worker PTY streams.

**To grill**

- Reattach: opening the screen for a run started before the window opened.
- "Take over in chat": what context the new session gets, and does the worker stop.
- History: past runs per lane, how long logs are kept.

---

## v0.3: chat, terminal, Kanban

### 9. Chat and artifacts

**Decided**

- Claude Agent SDK in the main process (structured events → tool-step cards, artifact cards, diffs); check the current SDK API before the first ticket.
- A session belongs to a project or to none; a no-project session runs in `~/.specwright/scratch/` with global skills only (brief §7).
- Chat is always full height; the artifact panel and terminal sit to its right.
- Slash commands call skills from `.claude/` and `~/.claude/`.

**To grill**

- Artifact cards: which tool events make one; Preview/Edit; "Discard / Accept and save" when the agent already wrote the file.
- Writing a spec or ticket from chat to GitHub vs disk (`/to-spec`, `/to-tickets`): confirming the list and blockers before publishing.
- Context chips: what attaching a spec/ticket/ADR puts into the prompt.
- Session storage and search (SQLite), and resuming a session.
- Permissions: how tool-use approval prompts surface in the UI.

### 10. Terminal panel

**Decided**

- xterm.js + node-pty; tabs Terminal/Problems; several shells; ⌘I "ask the agent about this output"; never covers the chat.

**To grill**

- What "Problems" lists, and from where.
- Pre-filled commands (the local merge, brief §6): how a command is offered but not run.

### 11. Kanban and lane panel

**Decided**

- Columns by ticket state; cards show Touches and the current step.
- Lane panel: lane → main branch, draft PR, merged tickets, Decisions and Unverified as separate lists, failed tickets.
- Specwright never merges: "Open PR on GitHub"; locally "Merge with agent" or "Open terminal"; disabled with the reason while tickets, decisions or a red gate remain (brief §6).

**To grill**

- Moving a card between columns: which moves are allowed (they change labels or close issues).
- Closing a decision: where the human's answer goes (a ticket comment, a new ticket, the PR).
- Several specs on one board, or one board per spec.

---

## v0.4: library, sessions, palette, UML, parity

### 12. Library

**Decided**

- Tabs Knowledge / Skills / Rules; knowledge is per project only; skills and rules from the project (`.claude/`) and global (`~/.claude/` or another agent's folder).
- ADR preview, "Cited by", glossary terms, context inclusion (always / when mentioned / never).
- "Customize" copies a default engine prompt into the project (ADR 0004).

**To grill**

- Where "context inclusion" is stored and how the agent honours it.
- Editing skills and rules in place, and for another agent's folder layout.

### 13. Sessions

**Decided**

- History like a chat app: search, filters All projects / This project / No project / Skills, grouped by date; project, source, spec, agent and time on each.

**To grill**

- Full-text search over what (messages, tool output, artifacts)?
- Deleting and exporting sessions.

### 14. Command palette

**Decided**

- ⌘P; groups Build, Specs and skills, Tickets; shortcuts.

**To grill**

- The full command list and which are context-dependent.

### 15. UML from code

**Decided**

- Class diagram first (OMG UML 2.5 relations), one namespace, generated on demand; PHP first (`nikic/php-parser`), TypeScript via the compiler API; highlight the classes a selected ticket touches; export `.puml` / `.xmi`. Code parser → JSON model → ELK → SVG.

**To grill**

- Running a PHP parser from an Electron app: bundled PHP, a sidecar, or a wasm parser.
- Mapping Touches keys to classes.
- Which diagram types beyond class, and when.

### 16. Engine parity with SchInternal

**Decided**

- Bring back the resolver, rechecker, PR writer and project hooks (generated files, renumbering), so SchInternal can move onto the engine (ADR 0001).

**To grill**

- The hook interface (when hooks run, what they may change).
- Multi-agent runs (Claude builds, Codex reviews): how the worker terminal shows two agents.
- Migrating SchInternal: its `project.yaml`, its overridden prompts, its multi-spec lanes (ADR 0002 forbids them).
