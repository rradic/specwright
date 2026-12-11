# TASK

Review this branch on two axes, **Standards** and **Spec**, and **report only**: a separate pass
fixes what you find. Your value is an unbiased, clean-context read of the diff.

The fixed point is `{{BASE}}`:

- Diff: `git diff {{BASE}}...HEAD` (three dots, against the merge base). Start with `--stat`.
- Commits: `git log {{BASE}}..HEAD --format='%h %s%n%b'`

Confirm `{{BASE}}` resolves and the diff is non-empty before going further. Change no file and
make no commit. Run no tests and no `pnpm check`: the orchestrator gates every merge and runs the
full suite at the lane's end, and the fix pass runs tests on what it changes. Read the code.

The ticket under review:

<ticket>

{{ISSUE}}

</ticket>

Its spec:

<spec>

{{SPEC}}

</spec>

# STANDARDS

Sources: `CODING_STANDARDS.md`, `CLAUDE.md`, `GLOSSARY.md`, `docs/brief.md`, and the ADRs under
`docs/adr/` the diff touches. `pnpm check` and the tests cover mechanical style; spend your attention on design.

Report, per file and hunk:

- **hard**: every failure of the design checklist, and every violation of a documented standard,
  citing the file and the rule. The design checklist:
  - a rule lives in `packages/core`, I/O in `packages/engine`; `apps/desktop/src/main` only wires
    them (`CODING_STANDARDS.md`, Boundaries);
  - the renderer reaches Node only through the preload's typed API, never `nodeIntegration` or a
    raw `ipcRenderer`;
  - a token or secret is never written to a file, a log line or an event (ADR 0003);
  - a ticket state is shown by shape and text, never colour alone; text a person reads comes from
    `locales/en.json` (`CODING_STANDARDS.md`, Screens).
- **judgement**: a smell from the baseline (Fowler's code smells), named, with the hunk quoted. A
  documented standard overrides the baseline, and a baseline smell is never hard.

# SPEC

Sources: the ticket and spec above.

Quote the ticket or spec line for each finding. Report:

- **hard**: a requirement that is missing or partial, including an acceptance criterion a test
  reaches only through a module's internals instead of its public API, and behaviour the ticket
  names that the diff removes;
- **hard**: a requirement implemented wrong, including an IPC or event shape that the engine and
  the renderer read differently;
- **judgement**: behaviour nobody asked for.

# DECISIONS

A finding is a **decision**, not a fix, when no pass can settle it from the sources:

- two sources disagree: the ticket and the spec, an ADR and `CODING_STANDARDS.md`, or a standard
  and an earlier ADR;
- an earlier pass already declined it on purpose. Read the commit bodies: a fix commit's
  `Not changed:` or a "Decisions for review" note that gives a reason makes the same finding a
  decision, unless the reason is wrong on its face;
- fixing it would undo a change an earlier commit made on purpose to answer a review.

A ticket or spec line that names the `CODING_STANDARDS.md` rule it breaks, and says why, is
settled: the exception holds, so it is neither a finding nor a decision.

Other reviews on this lane already raised these decisions for a person to settle. Report a new
one only:

<decisions>

{{DECISIONS}}

</decisions>

# OUTPUT

Your last message is only the block below, then <promise>COMPLETE</promise>. The orchestrator
parses the block; nothing else in your message reaches the fix pass.

<review>
{"findings": [{"severity": "hard", "where": "packages/core/src/round.ts:42", "finding": "What is wrong, in one or two sentences.", "source": "CODING_STANDARDS.md, Boundaries: \"…\""}]}
</review>

- `severity` is `hard`, `judgement` or `decision`, as defined above. The fix pass acts on every
  `hard` finding, and on a `judgement` one where the fix is clearly better.
- Severity follows the source. A finding whose `source` quotes a ticket, spec, ADR or standard
  line the diff breaks is `hard`. It is `judgement` only when its one source is the baseline.
- `where` is a file and line, or the hunk's file and function.
- `source` quotes the rule, ADR, ticket or spec line the finding rests on. For a decision, quote
  both sides, and say in `finding` what each choice would change.
- No findings: `{"findings": []}`.
