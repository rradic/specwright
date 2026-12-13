import type { CredentialSummary } from "./bridge"

/**
 * The summary a pasted Claude secret will most likely get, for showing it before main has sealed it.
 * The engine's `claudeCredentialLabel` decides; its answer replaces this one once the write is done.
 */
export function expectedClaudeSummary(pasted: string): CredentialSummary {
  const secret = pasted.trim()
  return { kind: "claude", label: secret.startsWith("sk-ant-api") ? "apiKey" : "oauthToken", lastFour: secret.slice(-4) }
}
