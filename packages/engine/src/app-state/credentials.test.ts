import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type AppState, openAppState } from "./app-state.js"
import { type Cipher, KeychainUnavailableError, machineAccounts, readCredentials, storeClaudeCredential } from "./credentials.js"

/** Stands in for `safeStorage`: the sealed bytes are the secret reversed and prefixed, never the plain text. */
const cipher: Cipher = {
  encrypt: async (plain) => new TextEncoder().encode(`sealed:${[...plain].reverse().join("")}`),
  decrypt: async (blob) => ({ plain: [...new TextDecoder().decode(blob).slice("sealed:".length)].reverse().join(""), reseal: false })
}

let dir: string
let state: AppState

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "specwright-credentials-"))
  state = openAppState(join(dir, "app.db"))
})
afterEach(async () => {
  state.close()
  await rm(dir, { recursive: true, force: true })
})

describe("storeClaudeCredential", () => {
  it("stores an OAuth token sealed, named by its kind and last four", async () => {
    const result = await storeClaudeCredential(state, cipher, "  sk-ant-oat01-secretvalueWXYZ\n")
    const summary = { kind: "claude", label: "oauthToken", lastFour: "WXYZ" }

    expect(result).toEqual({ ok: true, summary })
    expect(state.credentials()).toEqual([summary])
    expect(await readCredentials(state, cipher)).toEqual({ claude: "sk-ant-oat01-secretvalueWXYZ" })
  })

  it("names an API key as one and replaces the token before it", async () => {
    await storeClaudeCredential(state, cipher, "sk-ant-oat01-first1111")
    await storeClaudeCredential(state, cipher, "sk-ant-api03-keyvalue2222")

    expect(state.credentials()).toEqual([{ kind: "claude", label: "apiKey", lastFour: "2222" }])
    expect(await readCredentials(state, cipher)).toEqual({ claude: "sk-ant-api03-keyvalue2222" })
  })

  it("refuses an empty paste or one with spaces inside, storing nothing", async () => {
    expect(await storeClaudeCredential(state, cipher, "   ")).toEqual({ ok: false, refusal: "empty" })
    expect(await storeClaudeCredential(state, cipher, "two words")).toEqual({ ok: false, refusal: "spaces" })
    expect(state.credentials()).toEqual([])
  })

  it("refuses, storing nothing, when the keychain cannot seal", async () => {
    const locked: Cipher = { ...cipher, encrypt: async () => Promise.reject(new KeychainUnavailableError()) }

    expect(await storeClaudeCredential(state, locked, "sk-ant-oat01-abcd1234")).toEqual({ ok: false, refusal: "keychain" })
    expect(state.credentials()).toEqual([])
  })

  it("leaves no plain token in the database file", async () => {
    await storeClaudeCredential(state, cipher, "sk-ant-oat01-plainsecret9876")
    state.close()
    state = openAppState(join(dir, "app.db"))

    const bytes = await readFile(join(dir, "app.db"))
    expect(bytes.includes("sk-ant-oat01-plainsecret9876")).toBe(false)
    expect(await readCredentials(state, cipher)).toEqual({ claude: "sk-ant-oat01-plainsecret9876" })
  })
})

describe("readCredentials", () => {
  it("hands over nothing when no credential is stored", async () => {
    expect(await readCredentials(state, cipher)).toEqual({})
  })

  it("seals a credential again when the keychain asks for it", async () => {
    await storeClaudeCredential(state, cipher, "sk-ant-oat01-rotate5555")
    let sealed = 0
    const rotating: Cipher = {
      encrypt: async (plain) => {
        sealed++
        return new TextEncoder().encode(`new:${plain.length}`)
      },
      decrypt: async (blob) => ({ ...(await cipher.decrypt(blob)), reseal: true })
    }

    expect(await readCredentials(state, rotating)).toEqual({ claude: "sk-ant-oat01-rotate5555" })
    expect(sealed).toBe(1)
    expect(new TextDecoder().decode(state.credential("claude")?.blob)).toBe("new:23")
    expect(state.credentials()).toEqual([{ kind: "claude", label: "oauthToken", lastFour: "5555" }])
  })
})

describe("machineAccounts", () => {
  it("names the Claude credential this machine has, for onboarding's question", async () => {
    expect(machineAccounts(state)).toEqual({})
    await storeClaudeCredential(state, cipher, "sk-ant-api03-key3333")
    expect(machineAccounts(state)).toEqual({ claude: "apiKey" })
  })
})
