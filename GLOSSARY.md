# Specwright

A desktop IDE for spec-driven development: it takes a feature from grilling through spec and tickets to an agent-built branch a human merges.

## Language

### Planning

**Project**:
A repository on disk that Specwright works on; every spec, ticket, session and run belongs to one.
_Avoid_: workspace, repo (when meaning the Specwright concept)

**Source**:
Where a project's specs and tickets live: `local` (files in the repo) or `github` (issues). Chosen once per project.
_Avoid_: backend, provider, tracker (when meaning the user-facing choice)

**Spec**:
The problem, solution and decisions for one feature; the parent of its tickets.
_Avoid_: epic, PRD, feature request

**Ticket**:
One vertical slice of a spec, buildable and testable on its own.
_Avoid_: task, issue, story

**Touches**:
The keys naming the slices a ticket edits; two tickets sharing a key never run in the same round. A ticket with no Touches, or with `shared`, runs alone. Touches are checked when a ticket is written or edited, as warnings only: no Touches or `shared` (runs alone), a key new to the project (with the nearest known one), a key on `touches.ignore`.
_Avoid_: scope, area, lock

**Blocker**:
A ticket (or spec) that must be done before another can start.
_Avoid_: dependency, prerequisite

**Git prerequisite**:
What a folder needs from git before a lane can be cut from it: a repository, a git identity (`user.name` and `user.email`) to commit under, and a first commit on the base. Onboarding asks for the first two; the Overview says nothing can build until the last exists and offers "Create initial commit". Not a **Blocker**, which is between tickets.
_Avoid_: blocker, requirement

**Diagnostic**:
A problem the source found while reading a project's specs and tickets (a malformed file, a duplicate number, a missing parent, a blocker cycle, a blocker in another repo), reported with the file and the reason instead of stopping the read. An item with an error-level diagnostic is left out of every build.
_Avoid_: error, warning (as the noun for the record), lint

**Frontier**:
The tickets that could start now: open, `ready-for-agent`, owned by me or nobody, and every blocker done. Every other open ticket waits, with each reason it waits (not `ready-for-agent`, owned by someone else, blocked by which blockers, taken over in a session).
_Avoid_: ready queue, backlog

**Priority**:
The order frontier tickets go in, from the dependency graph (ADR 0005): longest **chain** (the longest run of open tickets waiting behind it) first, then most **unblocks** (every open ticket waiting behind it, transitively, counted once), then the lower number. Never set by hand.
_Avoid_: rank, importance, manual priority

### Building

**Lane**:
The branch one spec's tickets are merged into before it goes to the main branch, named `spec-<n>-<slug>` and found by its `spec-<n>-` prefix (two matches are refused). One spec, one lane.
_Avoid_: feature branch, integration branch

**Build**:
Agents turning a spec's ready tickets into merged work on its lane, run by run.
_Avoid_: sandcastle, AFK loop

**Run**:
One start of the build on one lane; it plays rounds until nothing is ready or the round cap is hit. At most one run per lane at a time.
_Avoid_: job, session

**Live run**:
A run between its `run.start` and its end: its `run.finish`, a `lock.takeover` naming it as the dead run, or its project's engine process exiting. Derived from run events alone; while any run is live the app keeps a tray icon, and quitting asks Stop or Keep in background (ADR 0003).
_Avoid_: active build, running job

**Run event**:
One thing that happened in a run (`run.start` (with whether the starter chose to be notified), `round.start`, `worker.start`, `step.start`, `step.finish`, `gate.result` (preflight, merge or lane-end, passed or not), `worker.failed`, `worker.merged`, `decision.raised`, `tracker.waiting`, `lock.takeover` (a start took over a dead run's lock), `instruction.delivered` (a queued instruction reached the agent at a step boundary, with that step), `instruction.dropped` (the worker finished before an instruction reached it), `round.finish`, and `run.finish` with why the run ended: `done`, `nothing-ready`, `round-cap`, `stopped`, `rate-limited` (with when the limit lifts), `lane-conflict` or `error`, and the lane's PR when it has one on GitHub), naming its run, lane, time and `seq` (numbered per run together with the run's worker output); one schema in core, sent over IPC and written as one line of `events.jsonl`.
_Avoid_: log line, message

**Round**:
One batch inside a run: up to the parallel limit of frontier tickets with disjoint Touches, built side by side.
_Avoid_: wave, iteration, batch

**Round plan**:
What the next round would do, from the frontier in priority order and the parallel limit: the tickets that go now (each with its priority reason), why each other frontier ticket waits (touches a taken ticket's key, runs alone, parallel limit reached), and the free slots with why each stays empty. One output for the dry-run, the Build dialog and the round view.
_Avoid_: schedule, batch plan

**Worker**:
One ticket being built inside a round, in its own sandbox and branch `issue-<n>`.
_Avoid_: job, agent (a worker uses several agents)

**Worker output**:
What a worker's agents and gates produce while it builds (agent text, tool calls and their results, gate command output), kept as blocks (`text`, `tool-call`, `tool-result`, `gate-output`), each with its run, ticket (none for the preflight and lane-end gates and the lane-end fix pass), role, step and `seq`, in the run's `<ticket>-<role>.jsonl` (`lane-<role>.jsonl`). Shown on the Build screen; never part of the run events.
_Avoid_: log (the run log is the run events), PTY, transcript

**Take over**:
A human stopping a worker and continuing its ticket in a chat session on the ticket's branch; the ticket fails as "taken over", and waits as "taken over in a session" while its take-over worktree (`.specwright/worktrees/takeover-<n>`) exists. "Hand back" commits the session's changes on `issue-<n>` and removes the worktree; "Discard take-over" removes it and leaves the branch as it was. Its work reaches the lane only through a later run (Retry), never by a direct merge.
_Avoid_: hand-off, intervene

**Sandbox image**:
The container image every sandbox of a project runs: built from the project's `.specwright/Dockerfile`, else the engine's default, and tagged `specwright-<repo-slug>:<hash of the Dockerfile>`, so editing the Dockerfile means building a new image before the next run. While only an earlier Dockerfile's image exists, the image is **stale**: the app says "Dockerfile changed: Rebuild image" and rebuilds only when asked.
_Avoid_: container (one image runs many containers)

**Role**:
The part an agent plays: in a run, implementer, reviewer, fixer, resolver, rechecker or writer, each with its own agent and model; in a session, chat (a take-over session also plays implementer).
_Avoid_: step (a step is what a worker is doing), persona

**Gate**:
The checks a lane must pass: the preflight gate (the merge gate without tests) before any ticket is claimed, the merge gate after each ticket merges into the lane, the lane-end gate once before the PR.
_Avoid_: CI, pipeline

**Not ready**:
An open ticket with no open blocker that is not yet `ready-for-agent`: it waits on triage, not on other work.
_Avoid_: draft, backlog

**Failed**:
A ticket that is still open and whose last run did not land it; its branch is kept as the resume point.
_Avoid_: blocked (that is a ticket with open blockers), error

### Human attention

**Decision**:
A review finding no fix pass may settle, because two sources disagree or an earlier pass declined it on purpose; kept per lane across runs, it stays open until a human closes it with their answer.
_Avoid_: question, open issue

**Unverified note**:
An assumption about an outside fact an agent could not check against a source, recorded in its commit for a human to confirm before merging.
_Avoid_: TODO, warning

**Session**:
A chat with an agent, belonging to a project (or to no project). A worker is not a session: its output is on the Build screen, never in the Sessions history. A session's spec is worked out from what it touched (the specs, tickets, ADRs and skills it attached, proposed, took over or called), never tagged by hand.
_Avoid_: conversation, thread, chat (as a noun for the record)

**Tab**:
One open context in a project's window: a spec, a spec's run ("Build #N", the lane's live or latest run), a session, or onboarding. Its dot shows that context's state by shape and text label, never a chosen colour; the activity bar chooses which screen of it shows, and a project's tabs come back when it reopens.
_Avoid_: document, editor (for the open context)

**Artifact**:
A file, spec or ticket an agent wrote or proposed in a session, shown as a card the human accepts or discards. A file is already on disk and discarding restores it; a spec or ticket is only a proposal until accepted, then written to the source. Proposed tickets are published together, each with its parent and blockers, or not at all: a failed step takes back (GitHub: closes as not planned) those already made.
_Avoid_: attachment, output, document

**Chip**:
A spec, ticket, ADR or the glossary attached to a chat message from the composer. Its content is read when the message is sent, not when the chip is added, and goes above the message; the transcript shows it as a chip. Terminal output ⌘I attaches (the selection, else the last command's output, else a shell's last 200 lines) is a chip too, but carries the text it took. A When mentioned knowledge document or rule that a message or its chips name is attached by inclusion as an auto chip, marked "auto", unless it is already attached by hand or given Always.
_Avoid_: context file, mention

**Command block**:
One command a shell of the terminal panel ran, drawn with its exit status and duration. A shell marks its prompts and commands (OSC 133) only with Specwright's shell integration, which zsh and bash load at start without the user's rc files being changed; any other shell is a plain terminal without blocks.
_Avoid_: cell, output block (that is a worker's)

### Library

**Knowledge**:
A markdown document an agent may be given as context: an ADR, the glossary, or a doc of facts (the business domain, an integration, the architecture). Belongs to the project or is global (the user's, across projects).
_Avoid_: docs, memory, context file

**Rule**:
A markdown document telling agents how to work (how the UI is built, which principles to follow). Belongs to the project or is global; one Specwright keeps can be aimed at chosen roles, while `CLAUDE.md` and `.claude/rules/` reach every Claude agent.
_Avoid_: guideline, convention, instruction

**Layout**:
Where one agent keeps the rules it always loads and its skills (for Claude Code: `CLAUDE.md`, `.claude/rules/`, `.claude/skills/`, `.claude/commands/`, the same under `~/.claude/`, and plugin skills), written as data so the Library scans another agent by adding its layout.
_Avoid_: agent config, folder map

**Inclusion**:
How a knowledge document, rule or skill reaches a project's agents: a mode (always, when mentioned, never) and the roles it goes to (`chat` and the build roles). A project's own items are set for the whole team; global items are set per person. A skill has no mode: it is included or not, for its roles, set per person (the project's on for every role by default, global ones for `chat` only). Sessions without a project have their own inclusion of global items, set in the Welcome window's Library and kept in the app's state, not in any project.
_Avoid_: context setting, attach (that is a chip)

**Roles map**:
`.specwright/roles.md`, generated from the project's own inclusion settings (never global items): for each build role, the project documents it always reads and those it reads when mentioned, with what mentions them. The Library rewrites it after each change it makes; a map that differs from the settings is a Problem with Regenerate. `CLAUDE.md` imports it with one line, `@.specwright/roles.md`, only when the user clicks "Add to CLAUDE.md" (ADR 0008).
_Avoid_: editing it by hand
