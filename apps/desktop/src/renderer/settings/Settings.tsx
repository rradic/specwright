import { type ReactNode, useState } from "react"
import type { CredentialSummary } from "../../shared/bridge"
import { useCredentials, useRemoveCredential } from "../data/credentials"
import { t } from "../i18n/t"
import { colors, radius } from "../theme/tokens"
import { secondaryButton } from "./buttons"
import { ClaudeCredentialField } from "./ClaudeCredentialField"
import { ProjectSettings } from "./ProjectSettings"

/** Settings, opened from the activity bar (spec #35): Accounts, and Project once `project` is set up. */
export function Settings({ project }: { project?: string | undefined }) {
  return (
    <div style={{ padding: "32px 32px 24px", display: "flex", flexDirection: "column", gap: 24, maxWidth: 720 }}>
      <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>{t("settings.title")}</h1>
      <Accounts />
      {project === undefined ? null : <ProjectSettings project={project} />}
    </div>
  )
}

function Accounts() {
  return (
    <section aria-labelledby="settings-accounts" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <header style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <h2 id="settings-accounts" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
          {t("settings.accounts")}
        </h2>
        <p style={{ margin: 0, fontSize: 13, color: colors.textMuted }}>{t("settings.accounts.lead")}</p>
      </header>
      <StoredAccounts />
      <Account title={t("settings.accounts.github")}>
        <p style={{ margin: 0, fontSize: 13, color: colors.textMuted }}>{t("settings.accounts.github.later")}</p>
      </Account>
    </section>
  )
}

/** The accounts app state holds; GitHub joins them in a later ticket. */
function StoredAccounts() {
  const credentials = useCredentials()
  if (credentials.isPending) {
    return <p style={{ margin: 0, fontSize: 13, color: colors.textMuted }}>{t("settings.accounts.loading")}</p>
  }
  if (credentials.isError) {
    return (
      <p role="alert" style={{ margin: 0, fontSize: 13 }}>
        {t("settings.accounts.loadFailed", { reason: credentials.error.message })}
      </p>
    )
  }
  return <ClaudeAccount credential={credentials.data.find((c) => c.kind === "claude")} />
}

function ClaudeAccount({ credential }: { credential: CredentialSummary | undefined }) {
  const [replacing, setReplacing] = useState(false)
  const remove = useRemoveCredential()
  const onSaved = () => setReplacing(false)

  return (
    <Account title={t("settings.accounts.claude")}>
      {credential === undefined ? (
        <>
          <p style={{ margin: 0, fontSize: 13, color: colors.textMuted }}>{t("settings.accounts.notConnected")}</p>
          <ClaudeCredentialField onSaved={onSaved} />
        </>
      ) : (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 13, flex: 1 }}>
              {t(credential.label === "apiKey" ? "settings.accounts.claude.apiKey" : "settings.accounts.claude.oauthToken", {
                lastFour: credential.lastFour
              })}
            </span>
            <button type="button" aria-expanded={replacing} onClick={() => setReplacing((r) => !r)} style={secondaryButton()}>
              {t(replacing ? "settings.accounts.cancel" : "settings.accounts.replace")}
            </button>
            <button type="button" onClick={() => remove.mutate("claude")} style={secondaryButton()}>
              {t("settings.accounts.remove")}
            </button>
          </div>
          {replacing ? <ClaudeCredentialField onSaved={onSaved} /> : null}
        </>
      )}
      {remove.isError ? (
        <p role="alert" style={{ margin: 0, fontSize: 12 }}>
          {t("settings.accounts.removeFailed", { reason: remove.error.message })}
        </p>
      ) : null}
    </Account>
  )
}

function Account({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset
      style={{
        margin: 0,
        padding: 16,
        minWidth: 0,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.item,
        background: colors.surface,
        display: "flex",
        flexDirection: "column",
        gap: 10
      }}
    >
      <legend style={{ padding: "0 4px", fontSize: 13, fontWeight: 600 }}>{title}</legend>
      {children}
    </fieldset>
  )
}
