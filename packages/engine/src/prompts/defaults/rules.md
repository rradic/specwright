- **Precedent first.** Before searching code for how something is done, grep the decision records
  under `{{ADR}}` and the glossary, `{{GLOSSARY}}`, for the concept: they name the decision to
  follow.
- **Secrets.** A token, key or password never goes into a file in the repo, a commit, a log line
  or a test fixture. The sandbox holds no credential for the issue tracker or the remote; don't
  look for one.
- **Issues** are the orchestrator's. Don't create, edit, comment on or close any.
- **Outside facts.** A fact about an outside service or library (an API's fields and limits, a
  library's options) comes from a source you can cite: the library's types or docs as installed,
  or the vendor's docs. Never present a guess as fact. When you can't verify one, build on your
  best assumption and end the commit body with an `Unverified:` section, one `- ` line per
  assumption saying what would confirm it. The loop lists every such note in the pull request
  for a human to check.
- **Dependencies.** Add one with the project's package manager and commit its lockfile in the
  same commit: the gates install from the lockfile as committed.
- **Vocabulary.** When you touch a term or a rule, grep the glossary and the decision records for
  it and update both in the same commit.
- **Checks.** Run them in the foreground and read the exit code (`; echo "exit $?"`), never a
  backgrounded run or a guess from a tail. A check runs clean: any warning it prints is yours.
- **Git worktrees.** `.git` is shared with the host and its other lanes. Never run
  `git worktree prune`, `remove`, `repair` or `move`, nor `git gc`. Don't push: the orchestrator
  pushes the lane.
