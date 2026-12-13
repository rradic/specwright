/**
 * The user's credentials (spec #35, ticket #41): sealed by main with Electron `safeStorage` (the OS
 * keychain) and stored as blobs in app state. The engine decides what a secret is and what may be
 * shown of it; only main's `Cipher` sees the keychain.
 */
import type { Credentials } from "../build/engine.js"
import type { MachineAccounts } from "../setup/plan.js"
import type { AppState, CredentialKind, CredentialSummary } from "./app-state.js"

/** Main's `safeStorage`: `reseal` when the keychain's key rotated and the blob should be sealed again. */
export interface Cipher {
  encrypt(plain: string): Promise<Uint8Array>
  decrypt(blob: Uint8Array): Promise<{ readonly plain: string; readonly reseal: boolean }>
}

export type ClaudeCredentialLabel = "oauthToken" | "apiKey"

/** API keys start `sk-ant-api`; anything else is taken as an OAuth token from `claude setup-token`. */
export function claudeCredentialLabel(secret: string): ClaudeCredentialLabel {
  return secret.startsWith("sk-ant-api") ? "apiKey" : "oauthToken"
}

/** Seals a pasted Claude token or API key and stores it, replacing the one before; returns what may be shown of it. */
export async function storeClaudeCredential(state: AppState, cipher: Cipher, pasted: string): Promise<CredentialSummary> {
  const secret = pasted.trim()
  if (secret === "") throw new Error("The pasted credential is empty.")
  if (/\s/.test(secret)) throw new Error("A token or API key has no spaces; paste only the credential.")
  const summary: CredentialSummary = { kind: "claude", label: claudeCredentialLabel(secret), lastFour: secret.slice(-4) }
  state.saveCredential({ ...summary, blob: await cipher.encrypt(secret) })
  return summary
}

/** Every stored credential in clear, for `start` only: main calls this the moment a run starts. */
export async function readCredentials(state: AppState, cipher: Cipher): Promise<Credentials> {
  const credentials: { -readonly [K in keyof Credentials]: Credentials[K] } = {}
  for (const kind of ["claude", "github"] as const satisfies readonly CredentialKind[]) {
    const stored = state.credential(kind)
    if (stored === undefined) continue
    const { plain, reseal } = await cipher.decrypt(stored.blob)
    if (reseal) state.saveCredential({ ...stored, blob: await cipher.encrypt(plain) })
    credentials[kind] = plain
  }
  return credentials
}

/** What this machine's stored credentials answer in onboarding: the Claude credential's kind. */
export function machineAccounts(state: AppState): MachineAccounts {
  const claude = state.credentials().find((c) => c.kind === "claude")
  return claude === undefined ? {} : { claude: claude.label === "apiKey" ? "apiKey" : "oauthToken" }
}
