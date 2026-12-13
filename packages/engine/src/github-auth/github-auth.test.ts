import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type AppState, openAppState } from "../app-state/app-state.js"
import type { Cipher } from "../app-state/credentials.js"
import { machineAccounts, readCredentials } from "../app-state/credentials.js"
import { type FakeClock, fakeClock } from "../clock.fake.js"
import { type CommandRunner, createGitHubAuth, DEFAULT_GITHUB_CLIENT_ID, type GitHubAuth } from "./github-auth.js"

/** Stands in for `safeStorage`: the sealed bytes are the secret reversed, never the plain text. */
const cipher: Cipher = {
  encrypt: async (plain) => new TextEncoder().encode([...plain].reverse().join("")),
  decrypt: async (blob) => ({ plain: [...new TextDecoder().decode(blob)].reverse().join(""), reseal: false })
}

const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", ...headers } })

/**
 * GitHub as the device flow and `GET /user` answer it
 * (https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow,
 * https://docs.github.com/en/rest/users/users#get-the-authenticated-user): the access-token answers
 * are queued by the test; every request is recorded with the time it was sent.
 */
function fakeGitHub(clock: FakeClock) {
  const tokenAnswers: Record<string, unknown>[] = []
  const users = new Map<string, { login: string; avatar_url: string; scopes: string }>()
  const requests: { url: string; at: number; body: string }[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input)
    const body = String(init?.body ?? "")
    requests.push({ url, at: clock.now(), body })
    if (url === "https://github.com/login/device/code") {
      return json({
        device_code: "device-123",
        user_code: "WDJB-MJHT",
        verification_uri: "https://github.com/login/device",
        expires_in: 900,
        interval: 5
      })
    }
    if (url === "https://github.com/login/oauth/access_token") return json(tokenAnswers.shift() ?? { error: "authorization_pending" })
    if (url === "https://api.github.com/user") {
      const token = new Headers(init?.headers).get("authorization")?.replace(/^Bearer /, "") ?? ""
      const user = users.get(token)
      if (user === undefined) return new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 })
      return json({ login: user.login, avatar_url: user.avatar_url }, { "x-oauth-scopes": user.scopes })
    }
    return new Response("not found", { status: 404 })
  }
  return { fetch, tokenAnswers, users, requests }
}

/** `gh` as a command runner: absent (the command can't be found), or logged in with `token`. */
function fakeGh(gh: { token?: string } | "absent"): CommandRunner {
  return async (command, args) => {
    if (command !== "gh" || gh === "absent") throw Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT" })
    if (args.join(" ") === "--version") return { exitCode: 0, stdout: "gh version 2.63.0\n", stderr: "" }
    if (args.join(" ") === "auth token") {
      return gh.token === undefined
        ? { exitCode: 1, stdout: "", stderr: "no oauth token found for github.com\n" }
        : { exitCode: 0, stdout: `${gh.token}\n`, stderr: "" }
    }
    return { exitCode: 1, stdout: "", stderr: "unknown command" }
  }
}

let dir: string
let state: AppState
let clock: FakeClock
let github: ReturnType<typeof fakeGitHub>

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "specwright-github-auth-"))
  state = openAppState(join(dir, "app.db"))
  clock = fakeClock("2026-12-13T10:00:00Z")
  github = fakeGitHub(clock)
  github.users.set("gho_devicetokenABCD", { login: "octocat", avatar_url: "https://avatars.example/octocat", scopes: "read:org, repo" })
})
afterEach(async () => {
  state.close()
  await rm(dir, { recursive: true, force: true })
})

const auth = (run: CommandRunner = fakeGh("absent")): GitHubAuth => createGitHubAuth({ state, cipher, run, fetch: github.fetch, clock })

/** Moves the clock on through every poll until `done` settles. */
async function drive<T>(done: Promise<T>): Promise<T> {
  let settled = false
  void done.finally(() => {
    settled = true
  })
  while (!settled) {
    await Promise.race([clock.sleeping(), done])
    if (settled) break
    clock.advance((clock.pending()[0] ?? clock.now()) - clock.now())
  }
  return done
}

const pollTimes = () =>
  github.requests
    .filter((r) => r.url === "https://github.com/login/oauth/access_token")
    .map((r) => (r.at - Date.parse("2026-12-13T10:00:00Z")) / 1000)

describe("the device flow", () => {
  it("shows a code, and on approval stores the token sealed with the account's login and avatar", async () => {
    const flow = auth()
    const code = await flow.requestCode()
    expect(code).toEqual({ ok: true, code: { userCode: "WDJB-MJHT", verificationUri: "https://github.com/login/device", expiresIn: 900 } })
    expect(new URLSearchParams(github.requests[0]?.body)).toEqual(
      new URLSearchParams({ client_id: DEFAULT_GITHUB_CLIENT_ID, scope: "repo read:org" })
    )

    github.tokenAnswers.push(
      { error: "authorization_pending" },
      { access_token: "gho_devicetokenABCD", token_type: "bearer", scope: "repo,read:org" }
    )
    const summary = { kind: "github", label: "octocat", lastFour: "ABCD", avatar: "https://avatars.example/octocat" }
    expect(await drive(flow.awaitApproval())).toEqual({ ok: true, summary })
    expect(pollTimes()).toEqual([5, 10])
    expect(state.credentials()).toEqual([summary])
    expect(await readCredentials(state, cipher)).toEqual({ github: "gho_devicetokenABCD" })
    expect(machineAccounts(state)).toEqual({ github: "octocat" })
  })

  it("waits longer between polls after slow_down, at the interval GitHub answers", async () => {
    const flow = auth()
    await flow.requestCode()
    github.tokenAnswers.push(
      { error: "slow_down", interval: 10 },
      { error: "authorization_pending" },
      { access_token: "gho_devicetokenABCD" }
    )

    expect((await drive(flow.awaitApproval())).ok).toBe(true)
    expect(pollTimes()).toEqual([5, 15, 25])
  })

  it("reports an expired code and a denied request as their reasons, storing nothing", async () => {
    const flow = auth()
    await flow.requestCode()
    github.tokenAnswers.push({ error: "expired_token" })
    expect(await drive(flow.awaitApproval())).toEqual({ ok: false, refusal: { kind: "expired" } })

    await flow.requestCode()
    github.tokenAnswers.push({ error: "access_denied" })
    expect(await drive(flow.awaitApproval())).toEqual({ ok: false, refusal: { kind: "denied" } })
    expect(state.credentials()).toEqual([])
  })

  it("gives up as expired once the code's lifetime has passed without an answer", async () => {
    const flow = auth()
    await flow.requestCode()
    expect(await drive(flow.awaitApproval())).toEqual({ ok: false, refusal: { kind: "expired" } })
    expect(Math.max(...pollTimes())).toBeLessThanOrEqual(900)
  })

  it("asks with the client id set in Settings, and back with the shipped one once it is cleared", async () => {
    const flow = auth()
    flow.setClientId("Ov23custom")
    expect(flow.clientId()).toEqual({ value: "Ov23custom", custom: true })
    await flow.requestCode()
    expect(new URLSearchParams(github.requests.at(-1)?.body).get("client_id")).toBe("Ov23custom")

    flow.setClientId("  ")
    expect(flow.clientId()).toEqual({ value: DEFAULT_GITHUB_CLIENT_ID, custom: false })
  })
})

describe("importing the gh login", () => {
  it("is offered only when gh is installed", async () => {
    expect(await auth(fakeGh("absent")).ghAvailable()).toBe(false)
    expect(await auth(fakeGh({ token: "gho_x" })).ghAvailable()).toBe(true)
  })

  it("verifies gh's token and stores it as the GitHub account", async () => {
    github.users.set("gho_fromgh1234", {
      login: "ada",
      avatar_url: "https://avatars.example/ada",
      scopes: "gist, read:org, repo, workflow"
    })

    expect(await auth(fakeGh({ token: "gho_fromgh1234" })).importGh()).toEqual({
      ok: true,
      summary: { kind: "github", label: "ada", lastFour: "1234", avatar: "https://avatars.example/ada" }
    })
    expect(await readCredentials(state, cipher)).toEqual({ github: "gho_fromgh1234" })
  })

  it("refuses a token whose scopes lack repo, naming the scopes it has", async () => {
    github.users.set("gho_noscope", { login: "ada", avatar_url: "https://avatars.example/ada", scopes: "gist, read:org" })

    expect(await auth(fakeGh({ token: "gho_noscope" })).importGh()).toEqual({
      ok: false,
      refusal: { kind: "missingScope", scopes: ["gist", "read:org"] }
    })
    expect(state.credentials()).toEqual([])
  })

  it("refuses when gh is not logged in, or its token is no longer valid", async () => {
    expect(await auth(fakeGh({})).importGh()).toEqual({ ok: false, refusal: { kind: "ghNotLoggedIn" } })
    expect(await auth(fakeGh({ token: "gho_revoked" })).importGh()).toEqual({ ok: false, refusal: { kind: "unauthorized" } })
    expect(await auth(fakeGh("absent")).importGh()).toEqual({ ok: false, refusal: { kind: "noGh" } })
  })
})

describe("a 401 from GitHub", () => {
  it("marks the account Reconnect needed: it no longer answers onboarding or reaches a run, until replaced", async () => {
    github.users.set("gho_fromgh1234", { login: "ada", avatar_url: "https://avatars.example/ada", scopes: "repo" })
    const flow = auth(fakeGh({ token: "gho_fromgh1234" }))
    await flow.importGh()

    expect(flow.unauthorized()).toBe(true)
    expect(flow.unauthorized()).toBe(false)
    expect(state.credentials()).toEqual([
      { kind: "github", label: "ada", lastFour: "1234", avatar: "https://avatars.example/ada", reconnect: true }
    ])
    expect(machineAccounts(state)).toEqual({})
    expect(await readCredentials(state, cipher)).toEqual({})

    await flow.importGh()
    expect(state.credentials()[0]?.reconnect).toBeUndefined()
  })
})
