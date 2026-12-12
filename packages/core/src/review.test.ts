import { describe, expect, test } from "vitest"
import { closeDecision, type Decision, type Finding, isOpen, needsFix, parseReview, raiseDecisions } from "./index.js"

const hard: Finding = { severity: "hard", where: "src/a.ts:3", finding: "No test.", source: "ticket: tested" }
const choice: Finding = { severity: "decision", where: "src/b.ts", finding: "Which timestamp format?", source: "ADR 1 vs spec" }

describe("parseReview", () => {
  test("reads the findings of the last <review> block, fenced or not", () => {
    const output = `first try <review>{"findings": []}</review>\nthen\n<review>\n\`\`\`json\n${JSON.stringify({ findings: [hard] })}\n\`\`\`\n</review>\n<promise>COMPLETE</promise>`
    expect(parseReview(output)).toEqual({ findings: [hard] })
  })

  test("says why a block is missing, not JSON or off the schema", () => {
    expect(parseReview("Looks good. <promise>COMPLETE</promise>")).toEqual({ error: "your last message has no <review> block" })
    expect(parseReview("<review>{findings: oops}</review>")).toMatchObject({
      error: expect.stringMatching(/^the <review> block is not JSON/)
    })
    expect(parseReview('<review>{"findings": [{"severity": "nit", "where": "", "finding": "x", "source": ""}]}</review>')).toMatchObject({
      error: expect.stringMatching(/^the <review> block does not match the schema/)
    })
  })
})

test("only hard and judgement findings need the fix pass", () => {
  expect(needsFix([choice])).toBe(false)
  expect(needsFix([choice, { ...hard, severity: "judgement" }])).toBe(true)
})

describe("decisions", () => {
  const closed: Decision = {
    id: 1,
    raisedBy: 2,
    text: "Old, answered",
    where: "",
    source: "",
    run: "2026-12-11T09-00-00Z",
    closed: { by: "Ada", answer: "ISO", at: "2026-12-11T10:00:00.000Z" }
  }
  const open: Decision = { id: 2, raisedBy: 2, text: "Old, open", where: "", source: "", run: "2026-12-11T09-00-00Z" }
  const other: Decision = { id: 3, raisedBy: 5, text: "Another ticket's", where: "", source: "", run: "2026-12-11T09-00-00Z" }

  test("a review's decision findings replace its own open ones and take the next ids; closed and other reviews' stay", () => {
    const { decisions, raised } = raiseDecisions([closed, open, other], {
      raisedBy: 2,
      run: "2026-12-12T10-30-00Z",
      findings: [hard, choice]
    })
    expect(raised).toEqual([
      { id: 4, raisedBy: 2, text: "Which timestamp format?", where: "src/b.ts", source: "ADR 1 vs spec", run: "2026-12-12T10-30-00Z" }
    ])
    expect(decisions).toEqual([closed, other, ...raised])
  })

  test("closing records who, the answer and when; the decision is no longer open", () => {
    const answer = { by: "Ada", answer: "Use ISO 8601.", at: "2026-12-12T11:00:00.000Z" }
    const after = closeDecision([open, other], 2, answer)
    expect(after).toEqual({ decisions: [{ ...open, closed: answer }, other], closed: { ...open, closed: answer } })
    expect("error" in after ? [] : after.decisions.filter(isOpen)).toEqual([other])
  })

  test("closing an unknown or already closed decision says why", () => {
    const answer = { by: "Ada", answer: "x", at: "2026-12-12T11:00:00.000Z" }
    expect(closeDecision([open], 9, answer)).toEqual({ error: "not-found" })
    expect(closeDecision([closed], 1, answer)).toEqual({ error: "closed" })
  })
})
