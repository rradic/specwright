import { type CSSProperties, useId, useState } from "react"
import type { Question } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { t } from "../i18n/t"
import { secondaryButton } from "../settings/buttons"
import { colors, fonts, radius, target } from "../theme/tokens"
import { reasonText } from "./reasons"

const group: CSSProperties = { margin: 0, padding: 0, border: "none", minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }
const legend: CSSProperties = { padding: 0, marginBottom: 8, fontSize: 13, fontWeight: 600 }
const note: CSSProperties = { color: colors.textMuted, fontSize: 12 }

/**
 * "Initialize git" for a folder that is no repository (ticket #40): `git init` on `base`, the
 * branch the base question holds. `onChanged` reads the plan again, which drops the question.
 */
export function GitQuestion({
  project,
  question,
  base,
  onChanged
}: {
  project: string
  question: Question
  base: string
  onChanged: () => void
}) {
  const bridge = useBridge()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const initialize = async () => {
    setBusy(true)
    setError(undefined)
    try {
      await bridge.initializeGit({ project, base })
      onChanged()
    } catch (e) {
      setError(t("onboarding.git.failed", { reason: (e as Error).message }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <fieldset style={group}>
      <legend style={legend}>{t("onboarding.question.git")}</legend>
      <span style={note}>{reasonText(question.reason)}</span>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <button type="button" disabled={busy} onClick={() => void initialize()} style={secondaryButton(busy)}>
          {t("onboarding.git.initialize")}
        </button>
        <span style={note}>{t("onboarding.git.onBase", { base })}</span>
      </div>
      {error ? (
        <p role="alert" style={{ margin: 0, fontSize: 13 }}>
          {error}
        </p>
      ) : null}
    </fieldset>
  )
}

const input: CSSProperties = {
  minWidth: 0,
  minHeight: target,
  boxSizing: "border-box",
  padding: "0 10px",
  borderRadius: radius.control,
  border: `1px solid ${colors.border}`,
  background: colors.canvas,
  color: colors.text,
  fontFamily: fonts.sans,
  fontSize: 13
}

/**
 * The git identity, while `user.name` or `user.email` is unset (ticket #40): two fields, prefilled
 * with what is set, saved to this repository's config only. `onChanged` reads the plan again.
 */
export function IdentityQuestion({ project, question, onChanged }: { project: string; question: Question; onChanged: () => void }) {
  const bridge = useBridge()
  const id = useId()
  const known = question.reason.kind === "identity" ? question.reason : { name: undefined, email: undefined }
  const [name, setName] = useState(known.name ?? "")
  const [email, setEmail] = useState(known.email ?? "")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const blank = name.trim() === "" || email.trim() === ""

  const save = async () => {
    setBusy(true)
    setError(undefined)
    try {
      await bridge.setGitIdentity({ project, name: name.trim(), email: email.trim() })
      onChanged()
    } catch (e) {
      setError(t("onboarding.identity.failed", { reason: (e as Error).message }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <fieldset style={group}>
      <legend style={legend}>{t("onboarding.question.identity")}</legend>
      <span style={note}>{reasonText(question.reason)}</span>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!blank && !busy) void save()
        }}
        style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", alignItems: "center", gap: 8, maxWidth: 480 }}
      >
        <label htmlFor={`${id}-name`} style={note}>
          {t("onboarding.identity.name")}
        </label>
        <input id={`${id}-name`} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} style={input} />
        <label htmlFor={`${id}-email`} style={note}>
          {t("onboarding.identity.email")}
        </label>
        <input
          id={`${id}-email`}
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          style={input}
        />
        <span />
        <div>
          <button type="submit" disabled={blank || busy} style={secondaryButton(blank || busy)}>
            {t("onboarding.identity.save")}
          </button>
        </div>
      </form>
      {error ? (
        <p role="alert" style={{ margin: 0, fontSize: 13 }}>
          {error}
        </p>
      ) : null}
    </fieldset>
  )
}
