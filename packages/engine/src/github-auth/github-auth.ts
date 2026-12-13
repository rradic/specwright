/**
 * Connecting the user's GitHub account without a terminal (ADR 0003; spec #35, ticket #42).
 *
 * The OAuth device flow
 * (https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow):
 * `POST /login/device/code` with the client id and scopes gives a user code to show and a device
 * code to poll `POST /login/oauth/access_token` with, no sooner than every `interval` seconds.
 * `authorization_pending` polls on; `slow_down` answers a longer `interval` to use from then on;
 * `expired_token` and `access_denied` end the flow with their reason.
 *
 * Importing `gh`'s login runs `gh auth token` (https://cli.github.com/manual/gh_auth_token).
 *
 * Either token is verified with `GET /user` (https://docs.github.com/en/rest/users/users#get-the-authenticated-user),
 * which names the login and avatar, and whose `X-OAuth-Scopes` header lists the token's scopes
 * (https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps): one
 * without `repo` is refused. The token is then sealed by the host's `Cipher` and stored as the
 * `github` credential, replacing the one before. A 401 from GitHub on any call marks it "Reconnect
 * needed" (`unauthorized`).
 */
import type { AppState, CredentialSummary } from "../app-state/app-state.js"
import { type Cipher, KeychainUnavailableError } from "../app-state/credentials.js"
import { type Clock, systemClock } from "../clock.js"

/**
 * The client id of the GitHub OAuth App Specwright ships, with the device flow enabled; Settings →
 * Accounts can replace it (`setClientId`).
 */
export const DEFAULT_GITHUB_CLIENT_ID = "Ov23liSpecwrightApp0"

/** The scopes the device flow asks for: `repo` to read and write issues, branches and PRs; `read:org` for organisation repos. */
export const GITHUB_SCOPES: readonly string[] = ["repo", "read:org"]

/** The app setting a replaced client id is stored under. */
export const CLIENT_ID_SETTING = "githubClientId"

/** Runs a command; rejects with `code: "ENOENT"` when it isn't installed. */
export type CommandRunner = (
  command: string,
  args: readonly string[]
) => Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }>

/** Why GitHub was not connected, as data the renderer words. */
export type GitHubRefusal =
  | { readonly kind: "expired" }
  | { readonly kind: "denied" }
  | { readonly kind: "noGh" }
  | { readonly kind: "ghNotLoggedIn" }
  | { readonly kind: "missingScope"; readonly scopes: readonly string[] }
  | { readonly kind: "unauthorized" }
  | { readonly kind: "keychain" }
  | { readonly kind: "failed"; readonly reason: string }

/** The code the user types at `verificationUri`, valid for `expiresIn` seconds. */
export interface DeviceCode {
  readonly userCode: string
  readonly verificationUri: string
  readonly expiresIn: number
}

export type DeviceCodeResult = { readonly ok: true; readonly code: DeviceCode } | { readonly ok: false; readonly refusal: GitHubRefusal }

export type ConnectResult =
  | { readonly ok: true; readonly summary: CredentialSummary }
  | { readonly ok: false; readonly refusal: GitHubRefusal }

export interface GitHubAuthOptions {
  readonly state: AppState
  /** Main's `safeStorage`. */
  readonly cipher: Cipher
  /** Runs `gh`. */
  readonly run: CommandRunner
  /** The global `fetch` by default; a test hands in a stub. */
  readonly fetch?: typeof globalThis.fetch
  /** The system clock by default; a test hands in one it moves. */
  readonly clock?: Clock
}

export interface GitHubAuth {
  /** The OAuth App client id in use, and whether it is one the user set. */
  clientId(): { readonly value: string; readonly custom: boolean }
  /** Replaces the client id; blank puts back the shipped one. */
  setClientId(id: string | undefined): void
  /** Starts the device flow, ending one in progress: the code to show the user. */
  requestCode(): Promise<DeviceCodeResult>
  /** Polls until the user approves the requested code, then stores the account; or why not. */
  awaitApproval(): Promise<ConnectResult>
  /** Stops waiting for the requested code; `awaitApproval` answers `expired`. */
  cancel(): void
  /** Whether `gh` is installed, so "Use existing gh login" can be offered. */
  ghAvailable(): Promise<boolean>
  /** Stores `gh`'s token as the account, once verified to carry `repo`. */
  importGh(): Promise<ConnectResult>
  /** GitHub answered 401 to the stored token: the account needs reconnecting. True when this newly marked it. */
  unauthorized(): boolean
}

const WEB = "https://github.com"
const API = "https://api.github.com"
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code"
/** GitHub's own step when `slow_down` names no interval. */
const SLOW_DOWN_STEP_S = 5

const why = (e: unknown) => (e instanceof Error ? e.message : String(e))
const record = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {})

interface Pending {
  readonly deviceCode: string
  readonly interval: number
  readonly deadline: number
  readonly abort: AbortController
}

export function createGitHubAuth(options: GitHubAuthOptions): GitHubAuth {
  const { state, cipher, run } = options
  const fetch = options.fetch ?? globalThis.fetch
  const clock = options.clock ?? systemClock
  let pending: Pending | undefined

  const clientId = () => {
    const custom = state.setting(CLIENT_ID_SETTING)
    return custom === undefined ? { value: DEFAULT_GITHUB_CLIENT_ID, custom: false } : { value: custom, custom: true }
  }

  /** POSTs a form to github.com's OAuth endpoints, asking for JSON. */
  async function post(path: string, form: Record<string, string>): Promise<Record<string, unknown>> {
    const response = await fetch(`${WEB}${path}`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString()
    })
    const body = record(await response.json().catch(() => undefined))
    if (!response.ok && typeof body.error !== "string") throw new Error(`GitHub answered ${response.status} for ${path}.`)
    return body
  }

  /** Verifies `token` with `GET /user`, then seals and stores it as the GitHub account. */
  async function connect(token: string): Promise<ConnectResult> {
    let response: Response
    try {
      response = await fetch(`${API}/user`, {
        headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "x-github-api-version": "2022-11-28" }
      })
    } catch (e) {
      return { ok: false, refusal: { kind: "failed", reason: why(e) } }
    }
    if (response.status === 401) return { ok: false, refusal: { kind: "unauthorized" } }
    if (!response.ok) return { ok: false, refusal: { kind: "failed", reason: `GitHub answered ${response.status} for GET /user.` } }
    const scopes = (response.headers.get("x-oauth-scopes") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    if (!scopes.includes("repo")) return { ok: false, refusal: { kind: "missingScope", scopes } }
    const user = record(await response.json().catch(() => undefined))
    if (typeof user.login !== "string") return { ok: false, refusal: { kind: "failed", reason: "GitHub named no login for the token." } }
    const summary: CredentialSummary = {
      kind: "github",
      label: user.login,
      lastFour: token.slice(-4),
      ...(typeof user.avatar_url === "string" ? { avatar: user.avatar_url } : {})
    }
    let blob: Uint8Array
    try {
      blob = await cipher.encrypt(token)
    } catch (e) {
      if (e instanceof KeychainUnavailableError) return { ok: false, refusal: { kind: "keychain" } }
      throw e
    }
    state.saveCredential({ ...summary, blob })
    return { ok: true, summary }
  }

  /** Polls for `flow`'s token at its interval until an answer ends it or its lifetime runs out. */
  async function poll(flow: Pending): Promise<{ token: string } | { refusal: GitHubRefusal }> {
    let interval = flow.interval
    const { signal } = flow.abort
    for (;;) {
      if (clock.now() + interval * 1000 > flow.deadline) return { refusal: { kind: "expired" } }
      await clock.sleep(interval * 1000, signal)
      if (signal.aborted) return { refusal: { kind: "expired" } }
      const answer = await post("/login/oauth/access_token", {
        client_id: clientId().value,
        device_code: flow.deviceCode,
        grant_type: DEVICE_GRANT
      })
      if (typeof answer.access_token === "string") return { token: answer.access_token }
      switch (answer.error) {
        case "authorization_pending":
          continue
        case "slow_down":
          interval = typeof answer.interval === "number" ? answer.interval : interval + SLOW_DOWN_STEP_S
          continue
        case "expired_token":
          return { refusal: { kind: "expired" } }
        case "access_denied":
          return { refusal: { kind: "denied" } }
        default:
          return { refusal: { kind: "failed", reason: String(answer.error_description ?? answer.error ?? "GitHub sent no token.") } }
      }
    }
  }

  const auth: GitHubAuth = {
    clientId,
    setClientId(id) {
      const value = id?.trim()
      state.saveSetting(CLIENT_ID_SETTING, value === undefined || value === "" ? undefined : value)
    },
    async requestCode() {
      auth.cancel()
      let answer: Record<string, unknown>
      try {
        answer = await post("/login/device/code", { client_id: clientId().value, scope: GITHUB_SCOPES.join(" ") })
      } catch (e) {
        return { ok: false, refusal: { kind: "failed", reason: why(e) } }
      }
      const { device_code, user_code, verification_uri, expires_in, interval } = answer
      if (typeof device_code !== "string" || typeof user_code !== "string" || typeof verification_uri !== "string") {
        return {
          ok: false,
          refusal: { kind: "failed", reason: String(answer.error_description ?? answer.error ?? "GitHub sent no device code.") }
        }
      }
      const lifetime = typeof expires_in === "number" ? expires_in : 900
      pending = {
        deviceCode: device_code,
        interval: typeof interval === "number" ? interval : SLOW_DOWN_STEP_S,
        deadline: clock.now() + lifetime * 1000,
        abort: new AbortController()
      }
      return { ok: true, code: { userCode: user_code, verificationUri: verification_uri, expiresIn: lifetime } }
    },
    async awaitApproval() {
      const flow = pending
      if (flow === undefined) return { ok: false, refusal: { kind: "expired" } }
      try {
        const polled = await poll(flow)
        if ("refusal" in polled) return { ok: false, refusal: polled.refusal }
        return await connect(polled.token)
      } catch (e) {
        return { ok: false, refusal: { kind: "failed", reason: why(e) } }
      } finally {
        if (pending === flow) pending = undefined
      }
    },
    cancel() {
      pending?.abort.abort()
      pending = undefined
    },
    async ghAvailable() {
      try {
        return (await run("gh", ["--version"])).exitCode === 0
      } catch {
        return false
      }
    },
    async importGh() {
      let out: Awaited<ReturnType<CommandRunner>>
      try {
        out = await run("gh", ["auth", "token"])
      } catch (e) {
        if ((e as { code?: unknown }).code === "ENOENT") return { ok: false, refusal: { kind: "noGh" } }
        return { ok: false, refusal: { kind: "failed", reason: why(e) } }
      }
      const token = out.stdout.trim()
      if (out.exitCode !== 0 || token === "") return { ok: false, refusal: { kind: "ghNotLoggedIn" } }
      return connect(token)
    },
    unauthorized() {
      const stored = state.credential("github")
      if (stored === undefined || stored.reconnect) return false
      state.markReconnect("github")
      return true
    }
  }
  return auth
}
