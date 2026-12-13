import { describe, expect, test } from "vitest"
import { decodeOutputLine, encodeOutputLine, type OutputBlock } from "./output.js"

const base = { run: "run-1", at: "2026-12-11T10:00:00.000Z" }

describe("worker output blocks", () => {
  const blocks: ReadonlyArray<OutputBlock> = [
    { kind: "text", ...base, seq: 3, ticket: 9, role: "implementer", step: "implement", text: "Writing the parser." },
    { kind: "tool-call", ...base, seq: 4, ticket: 9, role: "implementer", step: "implement", name: "Bash", input: "pnpm test" },
    { kind: "tool-result", ...base, seq: 5, ticket: 9, role: "reviewer", step: "review", output: "12 passed" },
    { kind: "gate-output", ...base, seq: 6, ticket: 9, role: "gate", step: "merge", chunk: "$ pnpm test\n" },
    // Preflight output: no ticket, no step.
    { kind: "gate-output", ...base, seq: 2, role: "gate", chunk: "ok\n" },
    // The lane-end fix pass: no ticket.
    { kind: "text", ...base, seq: 40, role: "fixer", step: "fix", text: "Fixing the lint." }
  ]

  test.each(blocks.map((b) => [`${b.kind} ${b.ticket ?? "lane"}-${b.role}`, b] as const))("%s survives a round trip", (_, block) => {
    const line = encodeOutputLine(block)
    expect(line).not.toContain("\n")
    expect(decodeOutputLine(line)).toEqual({ ok: true, block })
  })

  test("a block without its seq is invalid", () => {
    const decoded = decodeOutputLine(`{"kind":"text","run":"run-1","at":"2026-12-11T10:00:00.000Z","role":"implementer","text":"hi"}`)
    expect(decoded).toMatchObject({ ok: false })
    if (!decoded.ok) expect(decoded.message).toContain("seq")
  })

  test("an unknown kind or a line that is not JSON is an error, never a throw", () => {
    expect(decodeOutputLine(`{"kind":"image","run":"run-1","at":"2026-12-11T10:00:00.000Z","seq":1,"role":"gate"}`)).toMatchObject({
      ok: false
    })
    expect(decodeOutputLine(`{"kind":`)).toMatchObject({ ok: false })
  })
})
