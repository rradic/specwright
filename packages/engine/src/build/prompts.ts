/**
 * What the implementer's prompt gains when an earlier attempt at the ticket conflicted with the lane
 * and was set aside on `previous`: reuse what still applies from it.
 */
export function previousAttempt(args: { readonly base: string; readonly previous: string }): string {
  return `

An earlier attempt at this ticket conflicted with \`${args.base}\` and was set aside on branch \`${args.previous}\`. Start from \`${args.base}\`'s tip and reuse what still applies from it (\`git diff ${args.base}...${args.previous}\`).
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
