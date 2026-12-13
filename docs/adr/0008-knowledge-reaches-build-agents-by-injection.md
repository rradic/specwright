# Knowledge reaches build agents by injection; CLAUDE.md gets only a generated map

Knowledge, rules and skills reach a project's agents by inclusion: a mode (always, when mentioned, never) and the roles it goes to. For the build roles, the engine puts the content of what applies to a ticket into the role's prompt through `{{KNOWLEDGE}}`, read from the working tree's `project.yaml` (the project's own items, shared with the team) and the gitignored `.specwright/local.yaml` (global items, personal). `CLAUDE.md` gets only one line, `@.specwright/roles.md`, added when the user asks; that file is a generated map of which project items each build role reads, never edited by hand. Chat gets its items in the session's system prompt. Role-aimed rules live in `.specwright/agent-rules/` and `~/.specwright/agent-rules/`, outside `.claude/`, because Claude Code loads `CLAUDE.md` and `.claude/rules/` into every one of its agents, whatever the role.

## Considered Options

- Links per role written into `CLAUDE.md`, the agent reading the files itself: a worker sees only what is committed on its lane, so an inclusion changed in the Library would not reach it until committed; a personal global file can't be named in a committed file; and an agent can skip a link it was told to read.
- Injection only, nothing in `CLAUDE.md`: reliable, but nothing in the repo tells a human or an agent run outside Specwright which documents each role follows.
