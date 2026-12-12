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

/** The instructions a human sent for the ticket, as one phrase and a list; none when there are none. */
const listInstructions = (instructions: readonly string[]) =>
  `${instructions.length === 1 ? "this instruction" : "these instructions"} for the ticket:\n\n${instructions.map((i) => `- ${i}`).join("\n")}`

/** What a fix pass is told when a human sent instructions: appended to its findings; empty when none were sent. */
export function instructionsFinding(instructions: readonly string[]): string {
  return instructions.length === 0 ? "" : `\n\nA human also sent ${listInstructions(instructions)}`
}

/** The message that resumes the implementer's session with the instructions a human sent while it worked (#29). */
export function instructionPrompt(args: {
  readonly instructions: readonly string[]
  readonly complete: string
  readonly blocked: string
}): string {
  return `While you worked, a human sent ${listInstructions(args.instructions)}

Follow ${args.instructions.length === 1 ? "it" : "them"}, and commit your work. When the ticket is done and committed, output ${args.complete}. If you can't finish, output ${args.blocked} followed by why.
`
}
