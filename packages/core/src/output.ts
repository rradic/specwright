/**
 * Worker output (GLOSSARY) as blocks (#51): what a worker's agents and gates produce, one JSON line
 * per block in the run's `<ticket>-<role>.jsonl` (`lane-<role>.jsonl`), and the same block on the
 * output subscription. Never a run event; its `seq` shares the run's numbering with the events.
 */
import { Result, Schema } from "effect"
import { PositiveInt, Step, Timestamp } from "./events.js"

/** Who produced a block: one of the worker's agents, or its gate commands. */
export const OutputRole = Schema.Literals(["implementer", "reviewer", "fixer", "gate"])
export type OutputRole = typeof OutputRole.Type

/**
 * Every block names its run, when it was produced, its `seq`, its role and, when one owns it, the
 * ticket (absent for the preflight and lane-end gates and the lane-end fix pass) and the step
 * (absent for the preflight and lane-end gates; `fix` for the lane-end fix pass).
 */
const common = {
  run: Schema.NonEmptyString,
  at: Timestamp,
  seq: PositiveInt,
  ticket: Schema.optionalKey(PositiveInt),
  role: OutputRole,
  step: Schema.optionalKey(Step)
}

const block = <const K extends string, const F extends Schema.Struct.Fields>(kind: K, fields: F) =>
  Schema.Struct({ kind: Schema.Literal(kind), ...common, ...fields })

/** What the agent said. */
export const TextBlock = block("text", { text: Schema.String })
/** A tool the agent called, with its input as the agent's stream shows it. */
export const ToolCallBlock = block("tool-call", { name: Schema.String, input: Schema.String })
/** What a tool gave back to the agent. */
export const ToolResultBlock = block("tool-result", { output: Schema.String })
/** A chunk of a gate command's terminal output, the `$ command` line included. */
export const GateOutputBlock = block("gate-output", { chunk: Schema.String })

export const OutputBlock = Schema.Union([TextBlock, ToolCallBlock, ToolResultBlock, GateOutputBlock])
export type OutputBlock = typeof OutputBlock.Type
export type OutputBlockKind = OutputBlock["kind"]

/** A block's body: what an agent or a gate produced, before the engine names its run, seq, ticket, role and step. */
export type OutputBody =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "tool-call"; readonly name: string; readonly input: string }
  | { readonly kind: "tool-result"; readonly output: string }
  | { readonly kind: "gate-output"; readonly chunk: string }

/** What every block carries besides its body. */
export type OutputMeta = Omit<typeof OutputBlock.Type, keyof OutputBody> extends infer M ? { [K in keyof M]: M[K] } : never

/** The body of a block as text: what the agent said, the call, the result or the gate's chunk. */
export const blockBody = (block: OutputBlock | OutputBody): string => {
  switch (block.kind) {
    case "text":
      return block.text
    case "tool-call":
      return `${block.name} ${block.input}`
    case "tool-result":
      return block.output
    case "gate-output":
      return block.chunk
  }
}

/** A block from its body and meta; the compiler checks the body's kind against its fields. */
export const outputBlock = <B extends OutputBody>(body: B, meta: OutputMeta): B & OutputMeta => ({ ...body, ...meta })

export type DecodedOutputLine = { readonly ok: true; readonly block: OutputBlock } | { readonly ok: false; readonly message: string }

const decode = Schema.decodeUnknownResult(OutputBlock, { errors: "all" })

/** Decodes one worker output line. Never throws: a bad line gives a message naming the problem. */
export function decodeOutputLine(line: string): DecodedOutputLine {
  let json: unknown
  try {
    json = JSON.parse(line)
  } catch (e) {
    return { ok: false, message: `Not JSON: ${(e as Error).message}` }
  }
  const decoded = decode(json)
  if (Result.isFailure(decoded)) return { ok: false, message: `Invalid output block: ${decoded.failure.message}` }
  return { ok: true, block: decoded.success }
}

/** Encodes one block as a line (no trailing newline). */
export function encodeOutputLine(block: OutputBlock): string {
  return JSON.stringify(Schema.encodeSync(OutputBlock)(block))
}
