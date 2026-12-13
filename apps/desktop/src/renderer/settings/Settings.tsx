import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ReactNode, useId, useState } from "react"
import type { CredentialSummary } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { useCredentials, useRemoveCredential } from "../data/credentials"
import { t } from "../i18n/t"
import { colors, fonts, radius, target } from "../theme/tokens"
import { secondaryButton } from "./buttons"
import { ClaudeCredentialField } from "./ClaudeCredentialField"
import { GitHubConnect } from "./GitHubConnect"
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
    </section>
  )
}

/** The accounts app state holds: GitHub and Claude for builds. */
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
  return (
    <>
      <GitHubAccount credential={credentials.data.find((c) => c.kind === "github")} />
      <ClaudeAccount credential={credentials.data.find((c) => c.kind === "claude")} />
    </>
  )
}

/** The GitHub account: login and avatar with Replace and Remove, "Reconnect needed" once GitHub refused it, and the OAuth App's client id. */
function GitHubAccount({ credential }: { credential: CredentialSummary | undefined }) {
  const [replacing, setReplacing] = useState(false)
  const remove = useRemoveCredential()
  const connect = credential === undefined || credential.reconnect === true || replacing

  return (
    <Account title={t("settings.accounts.github")}>
      {credential === undefined ? (
        <p style={{ margin: 0, fontSize: 13, color: colors.textMuted }}>{t("settings.accounts.notConnected")}</p>
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {credential.avatar ? <img src={credential.avatar} alt="" width={24} height={24} style={{ borderRadius: "50%" }} /> : null}
          <span style={{ fontSize: 13, flex: 1 }}>{t("settings.accounts.github.login", { login: credential.label })}</span>
          {credential.reconnect ? null : (
            <button type="button" aria-expanded={replacing} onClick={() => setReplacing((r) => !r)} style={secondaryButton()}>
              {t(replacing ? "settings.accounts.cancel" : "settings.accounts.replace")}
            </button>
          )}
          <button type="button" onClick={() => remove.mutate("github")} style={secondaryButton()}>
            {t("settings.accounts.remove")}
          </button>
        </div>
      )}
      {credential?.reconnect ? (
        <p role="alert" style={{ margin: 0, fontSize: 12 }}>
          {t("settings.accounts.github.reconnect")}
        </p>
      ) : null}
      {connect ? <GitHubConnect onConnected={() => setReplacing(false)} /> : null}
      {remove.isError ? (
        <p role="alert" style={{ margin: 0, fontSize: 12 }}>
          {t("settings.accounts.removeFailed", { reason: remove.error.message })}
        </p>
      ) : null}
      <ClientIdField />
    </Account>
  )
}

/** The GitHub OAuth App client id the device flow asks with: Specwright's own until the user sets another. */
function ClientIdField() {
  const bridge = useBridge()
  const client = useQueryClient()
  const id = useId()
  const current = useQuery({ queryKey: ["githubClientId"], queryFn: () => bridge.githubClientId() })
  const [value, setValue] = useState<string>()
  const save = useMutation({
    mutationFn: (next: string) => bridge.saveGithubClientId(next),
    onSuccess: (saved) => {
      client.setQueryData(["githubClientId"], saved)
      setValue(undefined)
    }
  })
  if (!current.data) return null
  const shown = value ?? (current.data.custom ? current.data.value : "")

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate(shown)
      }}
      style={{ display: "flex", flexDirection: "column", gap: 6 }}
    >
      <label htmlFor={`${id}-input`} style={{ fontSize: 12, color: colors.textMuted }}>
        {t("settings.accounts.github.clientId")}
      </label>
      <div style={{ display: "flex", gap: 8 }}>
        <input
          id={`${id}-input`}
          spellCheck={false}
          autoComplete="off"
          aria-describedby={`${id}-hint`}
          placeholder={current.data.custom ? undefined : current.data.value}
          value={shown}
          onChange={(e) => setValue(e.target.value)}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: target,
            boxSizing: "border-box",
            padding: "0 10px",
            borderRadius: radius.control,
            border: `1px solid ${colors.border}`,
            background: colors.canvas,
            color: colors.text,
            fontFamily: fonts.mono,
            fontSize: 12
          }}
        />
        <button type="submit" disabled={save.isPending} style={secondaryButton(save.isPending)}>
          {t("settings.accounts.github.clientId.save")}
        </button>
      </div>
      <span id={`${id}-hint`} style={{ fontSize: 12, color: colors.textMuted }}>
        {t("settings.accounts.github.clientId.hint")}
      </span>
      {save.isError ? (
        <p role="alert" style={{ margin: 0, fontSize: 12 }}>
          {t("settings.accounts.github.clientId.saveFailed", { reason: save.error.message })}
        </p>
      ) : null}
    </form>
  )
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
