import { INCLUSION_MODES, INCLUSION_ROLES, type InclusionMode, TOKEN_WARNING } from "@specwright/core"
import type { CSSProperties } from "react"
import type { Inclusion, InclusionRole, InclusionView } from "../../shared/bridge"
import { type MessageKey, t } from "../i18n/t"
import { colors, fonts, target } from "../theme/tokens"
import { groupHeading, note } from "./parts"

export const roleLabel: Record<InclusionRole, MessageKey> = {
  chat: "library.role.chat",
  implementer: "library.role.implementer",
  reviewer: "library.role.reviewer",
  fixer: "library.role.fixer"
}

const modeLabel: Record<InclusionMode, MessageKey> = {
  always: "library.inclusion.mode.always",
  mentioned: "library.inclusion.mode.mentioned",
  never: "library.inclusion.mode.never"
}

/** A token count as people read it: grouped thousands. */
export const tokenCount = (tokens: number) => tokens.toLocaleString("en")

/** A role over the warning threshold, in one line: the footer's and Problems' words. */
export const overMessage = (role: InclusionRole, tokens: number) =>
  t("library.inclusion.over", { role: t(roleLabel[role]), tokens: tokenCount(tokens), limit: tokenCount(TOKEN_WARNING) })

/** Roles in short: "all roles" when every one, else each in order. */
const rolesSummary = (roles: readonly InclusionRole[]) =>
  roles.length === INCLUSION_ROLES.length
    ? t("library.inclusion.allRoles")
    : roles.length === 0
      ? t("library.inclusion.noRole")
      : INCLUSION_ROLES.filter((r) => roles.includes(r))
          .map((r) => t(roleLabel[r]))
          .join(", ")

/** An item's inclusion in short, for its list row: the mode and its roles ("all roles" when it goes to every one). */
export function inclusionSummary({ include, roles }: Inclusion): string {
  const mode = t(modeLabel[include])
  if (include === "never") return mode
  return t("library.inclusion.summary", { mode, roles: rolesSummary(roles) })
}

/** A skill's inclusion in short (#78): a skill is a switch, so "Included" with its roles, or "Not included". */
export const skillSummary = ({ include, roles }: Inclusion): string =>
  include === "never" ? t("library.skills.excluded") : t("library.skills.included", { roles: rolesSummary(roles) })

/** Role checkboxes, each change sent at once with the roles in their usual order. */
function RoleChoices({
  inclusion,
  onChange,
  disabled = false
}: {
  inclusion: Inclusion
  onChange: (inclusion: Inclusion) => void
  disabled?: boolean
}) {
  const toggle = (role: InclusionRole) => {
    const roles = inclusion.roles.includes(role) ? inclusion.roles.filter((r) => r !== role) : [...inclusion.roles, role]
    onChange({ ...inclusion, roles: INCLUSION_ROLES.filter((r) => roles.includes(r)) })
  }
  return (
    <fieldset aria-label={t("library.inclusion.roles")} style={{ ...row, border: 0, margin: 0, padding: 0 }}>
      {INCLUSION_ROLES.map((role) => (
        <label key={role} style={{ ...choice, ...(disabled ? { color: colors.textMuted, cursor: "default" } : {}) }}>
          <input type="checkbox" checked={inclusion.roles.includes(role)} disabled={disabled} onChange={() => toggle(role)} />
          {t(roleLabel[role])}
        </label>
      ))}
    </fieldset>
  )
}

/** Why the last change didn't save, if it didn't. */
const NotSaved = ({ error }: { error: string | undefined }) =>
  error === undefined ? null : (
    <p role="alert" style={note}>
      {t("library.inclusion.notSaved", { reason: error })}
    </p>
  )

/**
 * A skill's Inclusion control (#78): a switch, included in this project or not, and the roles it
 * goes to, greyed while it is off. Each change is sent at once; the skill itself is never changed.
 */
export function SkillInclusionControl({
  inclusion,
  onChange,
  error,
  fromRepo = false
}: {
  inclusion: Inclusion
  onChange: (inclusion: Inclusion) => void
  error?: string | undefined
  /** A project skill: build workers get it through the repo whatever is set here. */
  fromRepo?: boolean
}) {
  const on = inclusion.include !== "never"
  return (
    <fieldset aria-label={t("library.inclusion")} style={box}>
      <legend style={groupHeading}>{t("library.inclusion")}</legend>
      <label style={choice}>
        <input type="checkbox" checked={on} onChange={() => onChange({ ...inclusion, include: on ? "never" : "always" })} />
        {t("library.skills.include")}
      </label>
      <RoleChoices inclusion={inclusion} onChange={onChange} disabled={!on} />
      {fromRepo ? <p style={note}>{t("library.skills.fromRepo")}</p> : null}
      <NotSaved error={error} />
    </fieldset>
  )
}

/**
 * The Inclusion control (#75): the mode (Always / When mentioned / Never) and the roles the item
 * goes to. Each change is sent at once; `error` is why the last one didn't save.
 */
export function InclusionControl({
  inclusion,
  onChange,
  error
}: {
  inclusion: Inclusion
  onChange: (inclusion: Inclusion) => void
  error?: string | undefined
}) {
  return (
    <fieldset aria-label={t("library.inclusion")} style={box}>
      <legend style={groupHeading}>{t("library.inclusion")}</legend>
      <div role="radiogroup" aria-label={t("library.inclusion.mode")} style={row}>
        {INCLUSION_MODES.map((mode) => (
          <label key={mode} style={choice}>
            <input
              type="radio"
              name="inclusion-mode"
              checked={inclusion.include === mode}
              onChange={() => onChange({ ...inclusion, include: mode })}
            />
            {t(modeLabel[mode])}
          </label>
        ))}
      </div>
      <RoleChoices inclusion={inclusion} onChange={onChange} />
      <NotSaved error={error} />
    </fieldset>
  )
}

/** The Library's footer (#75): how many items each mode has, each role's estimated Always tokens, and a warning per role over 20k. */
export function InclusionFooter({ view }: { view: InclusionView }) {
  const count = (mode: InclusionMode) => view.items.filter((i) => i.inclusion.include === mode).length
  const over = INCLUSION_ROLES.filter((r) => view.estimate[r].over)
  return (
    <section aria-label={t("library.footer")} style={footer}>
      <span>{t("library.footer.counts", { always: count("always"), mentioned: count("mentioned"), never: count("never") })}</span>
      <span>
        {t("library.footer.estimate", {
          roles: INCLUSION_ROLES.map((r) =>
            t("library.footer.role", { role: t(roleLabel[r]), tokens: tokenCount(view.estimate[r].tokens) })
          ).join(" · ")
        })}
      </span>
      {over.map((role) => (
        <span key={role} role="status" style={{ color: colors.text }}>
          {t("library.footer.warning", { message: overMessage(role, view.estimate[role].tokens) })}
        </span>
      ))}
    </section>
  )
}

const box: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  margin: 0,
  padding: "8px 12px",
  border: `1px solid ${colors.border}`,
  borderRadius: 8,
  maxWidth: 880
}

const row: CSSProperties = { display: "flex", flexWrap: "wrap", gap: 12 }

const choice: CSSProperties = {
  minHeight: target,
  display: "flex",
  alignItems: "center",
  gap: 6,
  fontSize: 13,
  color: colors.text,
  fontFamily: fonts.sans,
  cursor: "pointer"
}

const footer: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "4px 16px",
  padding: "6px 12px",
  borderTop: `1px solid ${colors.border}`,
  fontSize: 12,
  color: colors.textMuted,
  fontFamily: fonts.sans
}
