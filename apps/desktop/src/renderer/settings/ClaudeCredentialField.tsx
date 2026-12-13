import { useId, useState } from "react"
import type { CredentialRefusal } from "../../shared/bridge"
import { useSaveClaudeCredential } from "../data/credentials"
import { type MessageKey, t } from "../i18n/t"
import { colors, fonts, radius, target } from "../theme/tokens"
import { secondaryButton } from "./buttons"

export const refusalKey = {
  empty: "credential.refusal.empty",
  spaces: "credential.refusal.spaces",
  keychain: "credential.refusal.keychain",
  storage: "credential.refusal.storage"
} as const satisfies Record<CredentialRefusal, MessageKey>

/**
 * The paste field for the Claude build credential, in onboarding and in Settings → Accounts: a
 * token from `claude setup-token` or an API key. The secret goes to main once, to be sealed; what
 * comes back names it only.
 */
export function ClaudeCredentialField({ onSaved }: { onSaved: () => void }) {
  const saveCredential = useSaveClaudeCredential()
  const id = useId()
  const [value, setValue] = useState("")
  const [error, setError] = useState<string>()

  const save = async () => {
    if (value.trim() === "") {
      setError(t("credential.refusal.empty"))
      return
    }
    setError(undefined)
    try {
      const result = await saveCredential.mutateAsync(value)
      if (result.ok) {
        setValue("")
        onSaved()
      } else {
        setError(t(refusalKey[result.refusal]))
      }
    } catch (e) {
      setError(t("credential.field.failed", { reason: (e as Error).message }))
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!saveCredential.isPending) void save()
      }}
      style={{ display: "flex", flexDirection: "column", gap: 6 }}
    >
      <label htmlFor={`${id}-input`} style={{ fontSize: 12, color: colors.textMuted }}>
        {t("credential.field.label")}
      </label>
      <div style={{ display: "flex", gap: 8 }}>
        <input
          id={`${id}-input`}
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-describedby={`${id}-hint`}
          value={value}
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
        <button type="submit" disabled={saveCredential.isPending} style={secondaryButton(saveCredential.isPending)}>
          {t("credential.field.save")}
        </button>
      </div>
      <span id={`${id}-hint`} style={{ fontSize: 12, color: colors.textMuted }}>
        {t("credential.field.hint")}
      </span>
      {error ? (
        <p role="alert" style={{ margin: 0, fontSize: 12 }}>
          {error}
        </p>
      ) : null}
    </form>
  )
}
