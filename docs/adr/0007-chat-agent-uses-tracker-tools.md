# The chat agent reads and proposes through tracker tools Specwright gives it

The chat agent (Claude Agent SDK) reaches specs and tickets only through tools Specwright gives it in-process (the SDK loads them as an in-process MCP server): reading items, and proposing a spec, tickets or an edit. A proposal publishes nothing: it opens a confirmation card (tickets, blockers, Touches warnings) and only the human's click writes it through the project's Tracker, local or GitHub alike. So one skill text (`/to-spec`, `/to-tickets`) serves both sources, the agent can't skip the confirmation, the token never reaches a shell, and a bad blocker or cycle comes back to the agent as the tool's result in the same turn.

## Considered Options

- `gh` from the skill, as this repo does: needs `gh` installed and logged in (ADR 0003 rules that out), a skill branch per source, and nothing stops the agent publishing without confirmation.
- Drafts written as local-source files that Specwright parses and publishes: reuses the local parser and the artifact flow for writing, but gives the agent no way to read GitHub issues, so it would reach for `gh` anyway.
