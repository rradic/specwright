# Coding standards

These are judgement calls a linter cannot check. Review applies every rule below to every diff.

## Boundaries

1. **Rules in core.** A rule about specs, tickets, the frontier, priority, rounds or ticket states lives in `packages/core`, as pure functions over plain data.
   Why: core is the one place both trackers, the engine and the renderer agree on; a rule copied into a screen drifts from the build.
2. **I/O in the engine.** Git, GitHub, the disk, sandboxes and agents are reached only from `packages/engine`, behind the tracker and run interfaces.
   Why: the engine is tested headless against a temp repo and a stubbed `fetch`; I/O anywhere else has no test.
3. **Electron main only wires.** `apps/desktop/src/main` connects the engine and core to IPC and owns windows, tray and keychain; it makes no decision of its own.
   Why: no gate launches Electron, so logic there runs untested.
4. **One typed bridge.** The renderer talks to the main process only through the preload's typed API; a new channel is added there, with its payload type, once.
   Why: a raw channel name in two places is a contract nobody checks.
5. **One event shape.** A run's events have one schema, in core; the IPC stream, `events.jsonl` and the screens all read that type.
   Why: the screens replay history from the file and live events from IPC; two shapes would show two different runs.

**Review:** A diff that adds a conditional on ticket or run state outside `packages/core` names the core function it should call instead.

## Screens

Each screen answers its reader's question at the top (what is ready, what is running, what waits on me). Everything else sits lower or folds away.

1. **One colour, one meaning.** The accent marks actions, links and selection only; status colours mark ticket states only.
   Why: an accent-coloured state reads as a button, and a status-coloured button reads as a state.
2. **State never by colour alone.** Every ticket state has its shape (dashed circle, ring, half circle, ✕, ✓) and a text label for screen readers.
   Why: colour-blind readers and screenshots in grey lose colour-only state.
3. **One primary action per view.** A view has at most one filled button; the rest are secondary.
   Why: two primaries make the reader decide which one the screen is for.
4. **Unfinished stays visible.** Open decisions, failed tickets and a red gate show where the reader looks first (the top bar's "N decisions waiting", the lane panel), never only in a log.
   Why: what needs a human and hides in a log waits forever.
5. **Disabled says why.** A disabled control carries the reason ("A run is active on spec-7", "3 tickets still open"); nothing looks clickable that does nothing.
   Why: a dead button with no reason reads as a bug.
6. **Targets at least 32 px.**
   Why: dense IDE chrome tempts 20 px icons nobody can hit.
7. **Text from the locale.** Every string a person reads comes from `locales/en.json`; keys name the meaning (`lane.merge.disabled.openTickets`), not the screen position.
   Why: a literal can't be translated, and a positional key breaks when the layout moves.

**Review:** A diff that adds a status to a screen names its shape and text label, and confirms it uses no accent colour.

## Actions

1. **Optimistic, with a way back.** A change the user makes in the IDE shows at once and rolls back with a notice saying why if its write fails.
   Why: the brief promises changes are visible immediately (docs/brief.md §5).
2. **Nothing needs a terminal.** A step the user must take is a button; the built-in terminal is for watching and for the user's own commands (ADR 0003).
   Why: an IDE that sends people to a shell has not done its job.
3. **Specwright never merges a lane.** Merge actions open the PR on GitHub or hand the merge to the user or an agent (docs/brief.md §6).
   Why: the merge to the main branch is the one decision the human keeps.
