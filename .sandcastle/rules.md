- **Layout.** `packages/core/src` (the domain: frontier, priority, round, ticket state; pure
  TypeScript, no Node or Electron imports), `packages/engine/src` (the build loop and the
  trackers, `local` and `github`; Node), `apps/desktop/src` (Electron: `main/`, `preload/`,
  `renderer/`). Tests sit next to the code as `*.test.ts(x)`.
- **Precedent first.** Before searching code for how something is done, grep `docs/adr/`,
  `docs/brief.md` and `GLOSSARY.md` for the concept: they name the decision to follow (e.g. ADR
  0002: one spec per lane, branches `spec-<n>-<slug>` and `issue-<n>`; ADR 0005: priority comes
  from the dependency graph).
- **Logic out of Electron.** A rule goes in `packages/core`; anything that talks to git, GitHub,
  the disk or a sandbox goes in `packages/engine`. `apps/desktop/src/main` only wires them to IPC;
  the renderer reaches Node only through the preload's typed API. No gate launches Electron, so
  logic left in `main/` is logic no test reaches.
- **UI text.** Every string a person reads comes from `apps/desktop/src/renderer/locales/en.json`
  through the typed `t()`; never a literal in a component.
- **Secrets.** Tokens live in the OS keychain (Electron `safeStorage`), never in a file in the
  repo, a dotfile or a log line (ADR 0003).
- **GitHub issues** are the orchestrator's. Don't touch them.
- **Outside facts.** A fact about an outside service or library (the GitHub REST API's fields
  and limits, the Claude Agent SDK's events, Electron's APIs, `@ai-hero/sandcastle`'s options)
  comes from a source you can cite: the library's types in `node_modules`, its docs, or the
  vendor's docs. Never present a guess as fact. When you can't verify one, build on your best
  assumption and end the commit body with an `Unverified:` section, one `- ` line per assumption
  saying what would confirm it. The loop lists every such note in the PR for a human to check.
- **Dependencies.** Add one with `pnpm add --filter <package>`, then commit `pnpm-lock.yaml`. The
  gate installs with `--frozen-lockfile`. The sandbox skips Electron's binary download
  (`ELECTRON_SKIP_BINARY_DOWNLOAD=1`); don't add a step that needs it.
- **Vocabulary.** When you touch a term, ticket number or rule, grep `GLOSSARY.md` and `docs/adr/`
  for it and update both in the same commit.
- **Checks.** Run them in the foreground and read the exit code (`; echo "exit $?"`), never a
  backgrounded run or a guess from a tail. Run `pnpm fix 2>&1 | tail -30` before `pnpm check`: it
  applies the formatter and the safe lint fixes, so `pnpm check` shows only what needs you.
  `pnpm check` runs clean: any warning it prints is yours.
- **Git worktrees.** `.git` is shared with the host and its other lanes. Never run
  `git worktree prune`, `remove`, `repair` or `move` (the sandbox refuses them), nor `git gc`. A
  scratch checkout from `git worktree add` is deleted with `rm -rf`; the orchestrator prunes it.
