/**
 * The user's credentials (spec #35, ticket #41): sealed by main with Electron `safeStorage` (the OS
 * keychain) and stored as blobs in app state. The engine decides what a secret is and what may be
 * shown of it; only main's `Cipher` sees the keychain.
 */
import type { Credentials } from "../build/engine.js"
import type { MachineAccounts } from "../setup/plan.js"
import type { AppState, CredentialKind, CredentialSummary } from "./app-state.js"
import { type ClaudeCredentialLabel, claudeCredentialLabel } from "./credential-label.js"

/** Main's `safeStorage`: `reseal` when the keychain's key rotated and the blob should be sealed again. */
export interface Cipher {
  encrypt(plain: string): Promise<Uint8Array>
  decrypt(blob: Uint8Array): Promise<{ readonly plain: string; readonly reseal: boolean }>
}

export type { ClaudeCredentialLabel }
export { claudeCredentialLabel }

/** A `Cipher` throws this when the OS keychain cannot seal; the store reports it as a refusal. */
export class KeychainUnavailableError extends Error {
  constructor() {
    super("The OS keychain is not available.")
    this.name = "KeychainUnavailableError"
  }
}

/** Why a pasted credential was not stored: data the renderer words from its locale file. */
export type CredentialRefusal = "empty" | "spaces" | "keychain" | "storage"

export type StoreResult =
  | { readonly ok: true; readonly summary: CredentialSummary }
  | { readonly ok: false; readonly refusal: CredentialRefusal }

/** Seals a pasted Claude token or API key and stores it, replacing the one before; returns what may be shown of it, or why it was refused. */
export async function storeClaudeCredential(state: AppState, cipher: Cipher, pasted: string): Promise<StoreResult> {
  const secret = pasted.trim()
  if (secret === "") return { ok: false, refusal: "empty" }
  if (/\s/.test(secret)) return { ok: false, refusal: "spaces" }
  const summary: CredentialSummary = { kind: "claude", label: claudeCredentialLabel(secret), lastFour: secret.slice(-4) }
  let blob: Uint8Array
  try {
    blob = await cipher.encrypt(secret)
  } catch (e) {
    if (e instanceof KeychainUnavailableError) return { ok: false, refusal: "keychain" }
    throw e
  }
  try {
    state.saveCredential({ ...summary, blob })
  } catch {
    return { ok: false, refusal: "storage" }
  }
  return { ok: true, summary }
}

/** Every stored credential in clear, for `start` only: main calls this the moment a run starts. */
export async function readCredentials(state: AppState, cipher: Cipher): Promise<Credentials> {
  const credentials: { -readonly [K in keyof Credentials]: Credentials[K] } = {}
  for (const kind of ["claude", "github"] as const satisfies readonly CredentialKind[]) {
    const plain = await readCredential(state, cipher, kind)
    if (plain !== undefined) credentials[kind] = plain
  }
  return credentials
}

/**
 * One stored credential in clear: the GitHub token as a project's engine opens, for its tracker.
 * A token GitHub refused (401) is not handed out; the account waits to be reconnected.
 */
export async function readCredential(state: AppState, cipher: Cipher, kind: CredentialKind): Promise<string | undefined> {
  const stored = state.credential(kind)
  if (stored === undefined || stored.reconnect) return undefined
  const { plain, reseal } = await cipher.decrypt(stored.blob)
  if (reseal) state.saveCredential({ ...stored, blob: await cipher.encrypt(plain) })
  return plain
}

/** What this machine's stored credentials answer in onboarding: the Claude credential's kind, and the GitHub login unless it needs reconnecting. */
export function machineAccounts(state: AppState): MachineAccounts {
  const stored = state.credentials()
  const claude = stored.find((c) => c.kind === "claude")
  const github = stored.find((c) => c.kind === "github" && !c.reconnect)
  return {
    ...(claude === undefined ? {} : { claude: claude.label === "apiKey" ? "apiKey" : "oauthToken" }),
    ...(github === undefined ? {} : { github: github.label })
  }
}
