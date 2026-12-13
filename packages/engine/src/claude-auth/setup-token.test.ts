import { describe, expect, it } from "vitest"
import { captureSetupToken, watchSetupToken } from "./setup-token.js"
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
