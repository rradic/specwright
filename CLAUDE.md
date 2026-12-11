# Specwright

A desktop IDE for spec-driven development around Claude Code: grill → spec → tickets → build → merge. The product brief is `docs/brief.md`.

## Agent skills

Checks: after code changes, run `pnpm check && pnpm test` before calling work done.

### Issue tracker

Specs and tickets for building Specwright live only as GitHub issues in `rradic/specwright` (via the `gh` CLI), each assigned to its creator (`--assignee @me`). A spec is labelled `spec` and titled `Spec: …`; its tickets are labelled `ticket`, linked as its sub-issues, and ordered with GitHub's native "blocked by" dependencies. Never in `.scratch/` or other files. See `docs/agents/issue-tracker.md`.

(The product itself supports a local source too; that is a feature of Specwright, not how this repo is run.)

### Sandcastle

`pnpm sandcastle --spec <n>` builds a spec's tickets AFK on its lane, `spec-<n>-<slug>`. See `docs/agents/sandcastle.md`, ADR 0002 and ADR 0005.

### Triage labels

The five canonical roles, each label equal to its name (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root `GLOSSARY.md` and `docs/adr/`, shared by every package in the monorepo. See `docs/agents/domain.md`.

Review standards: CODING_STANDARDS.md (read during review).
