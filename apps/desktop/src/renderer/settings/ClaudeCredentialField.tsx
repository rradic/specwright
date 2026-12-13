import { useId, useState } from "react"
import type { CredentialSummary } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { t } from "../i18n/t"
import { colors, fonts, radius, target } from "../theme/tokens"
import { secondaryButton } from "./buttons"

/**
 * The paste field for the Claude build credential, in onboarding and in Settings → Accounts: a
 * token from `claude setup-token` or an API key. The secret goes to main once, to be sealed; what
 * comes back names it only.
 */
export function ClaudeCredentialField({ onSaved }: { onSaved: (saved: CredentialSummary) => void }) {
  const bridge = useBridge()
  const id = useId()
  const [value, setValue] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const empty = value.trim() === ""

  const save = async () => {
    setSaving(true)
    setError(undefined)
    try {
      const saved = await bridge.saveClaudeCredential(value)
      setValue("")
      onSaved(saved)
    } catch (e) {
      setError(t("credential.field.failed", { reason: (e as Error).message }))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!empty && !saving) void save()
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
        <button
          type="submit"
          disabled={empty || saving}
          aria-describedby={empty ? `${id}-empty` : undefined}
          style={secondaryButton(empty || saving)}
        >
          {t("credential.field.save")}
        </button>
      </div>
      <span id={`${id}-hint`} style={{ fontSize: 12, color: colors.textMuted }}>
        {t("credential.field.hint")}
      </span>
      {empty ? (
        <span id={`${id}-empty`} hidden>
          {t("credential.field.empty")}
        </span>
      ) : null}
      {error ? (
        <p role="alert" style={{ margin: 0, fontSize: 12 }}>
          {error}
        </p>
      ) : null}
    </form>
  )
}
