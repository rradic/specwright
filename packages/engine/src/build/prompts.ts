/**
 * The implementer's prompt. A minimal stand-in: the default prompts, ported from `.sandcastle/`
 * with `.specwright/prompts/` overrides (ADR 0004), are ticket #32's.
 */
export function implementPrompt(args: {
  readonly issue: string
  readonly spec: string
  readonly branch: string
  readonly base: string
  readonly complete: string
  readonly blocked: string
  /** The branch an earlier attempt left when it conflicted with the lane, to reuse what still applies. */
  readonly previous?: string
}): string {
  return `# TASK

Implement the ticket below on branch \`${args.branch}\`, cut from \`${args.base}\`. Commit your work.

<ticket>

${args.issue}

</ticket>

It is a sub-issue of this spec, which you need for context but must not implement beyond the ticket:

<spec>

${args.spec}

</spec>

${
  args.previous === undefined
    ? ""
    : `An earlier attempt at this ticket conflicted with \`${args.base}\` and was set aside on branch \`${args.previous}\`. Start from \`${args.base}\`'s tip and reuse what still applies from it (\`git diff ${args.base}...${args.previous}\`).

`
}When the ticket is done and committed, output ${args.complete}. If you can't finish, output ${args.blocked} followed by why.
`
}
