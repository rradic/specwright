import { describe, expect, it } from "vitest"
import { captureSetupToken, maskSetupTokenOutput, watchSetupToken } from "./setup-token.js"
import { prompt, success, token, wrapped } from "./setup-token.sample.js"

describe("captureSetupToken", () => {
  it("finds the token in the command's output", () => {
    expect(captureSetupToken(prompt + success)).toBe(token)
  })

  it("finds a token Ink wrapped across lines", () => {
    expect(captureSetupToken(prompt + wrapped)).toBe(token)
  })

  it("finds nothing while the command still waits for the code", () => {
    expect(captureSetupToken(prompt)).toBeUndefined()
  })

  it("finds nothing when the output says something else where the token was", () => {
    const changed = success.replace(token, "Token\x1b[1Csaved\x1b[1Cto\x1b[1Cyour\x1b[1Ckeychain.")
    expect(captureSetupToken(prompt + changed)).toBeUndefined()
  })

  it("finds nothing in a token of another shape", () => {
    expect(captureSetupToken(prompt + success.replace(token, `cl-${token.slice(7)}`))).toBeUndefined()
  })

  it("does not take a token whose line has not ended, unless the command has", () => {
    const cut = (prompt + success).slice(0, (prompt + success).indexOf(token) + 40)
    expect(captureSetupToken(cut)).toBeUndefined()
    expect(captureSetupToken(`${cut}\r\r\n`)).toBeUndefined()
    expect(captureSetupToken(`${prompt}${success.slice(0, success.indexOf(token) + token.length)}`, { ended: true })).toBe(token)
  })
})

describe("watchSetupToken", () => {
  it("reports the token once, from output that arrives in pieces", () => {
    const found: string[] = []
    const watch = watchSetupToken((t) => found.push(t))
    const output = prompt + wrapped + success
    for (let i = 0; i < output.length; i += 7) watch.write(output.slice(i, i + 7))
    watch.end()
    expect(found).toEqual([token])
  })

  it("reports nothing for output with no token", () => {
    const found: string[] = []
    const watch = watchSetupToken((t) => found.push(t))
    watch.write(prompt)
    watch.end()
    expect(found).toEqual([])
  })
})

describe("masking the token in what is shown (#43)", () => {
  const dots = (s: string) => s.replace(/[A-Za-z0-9_-]/g, "•")

  it("holds the token's line back until released, then shows it masked", () => {
    const mask = maskSetupTokenOutput()
    const shown = mask.write(prompt) + mask.write(success)
    expect(shown).not.toContain("sk-ant-oat")
    const rest = mask.release()
    expect(rest).not.toContain(token.slice(10))
    expect(rest).toContain(dots(token))
    expect(rest).toContain("Store")
  })

  it("masks a token wrapped across lines and one cut between chunks", () => {
    const mask = maskSetupTokenOutput()
    let shown = mask.write(wrapped.slice(0, 40))
    shown += mask.write(wrapped.slice(40, 200))
    shown += mask.write(wrapped.slice(200))
    shown += mask.release()
    for (let i = 0; i + 12 <= token.length; i += 6) expect(shown).not.toContain(token.slice(i, i + 12))
  })

  it("passes output without a token through unchanged", () => {
    const mask = maskSetupTokenOutput()
    expect(mask.write(prompt) + mask.release()).toBe(prompt)
  })
})
