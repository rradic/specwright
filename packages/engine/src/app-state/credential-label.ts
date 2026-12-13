/** What a Claude secret is, as a label that may be shown (spec #35, ticket #41); shared by app state, setup and the sandbox env. */
export type ClaudeCredentialLabel = "oauthToken" | "apiKey"

/** API keys start `sk-ant-api`; anything else is taken as an OAuth token from `claude setup-token`. */
export function claudeCredentialLabel(secret: string): ClaudeCredentialLabel {
  return secret.startsWith("sk-ant-api") ? "apiKey" : "oauthToken"
}
