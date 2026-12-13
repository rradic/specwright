import { useAgents } from "../data/agents"
import { t } from "../i18n/t"
import { colors, radius, target } from "../theme/tokens"

/**
 * The top bar's agent picker: "Claude Code" with a dot for whether `claude` is on the PATH, filled
 * when found and hollow when not, with the state in words too (Screens 2). No dropdown yet.
 */
export function AgentPicker() {
  const agents = useAgents()
  const found = agents.data?.claude
  const state = found === undefined ? undefined : t(found ? "agent.claude.found" : "agent.claude.missing")
  return (
    // biome-ignore lint/a11y/useSemanticElements: an inline group in the top bar, not a form section; a fieldset would bring a legend's layout
    <span
      role="group"
      aria-label={t("agent.picker.label")}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        minHeight: target,
        padding: "0 10px",
        borderRadius: radius.control,
        border: `1px solid ${colors.border}`,
        color: colors.text,
        fontSize: 12
      }}
    >
      {state === undefined ? null : (
        <span
          role="img"
          aria-label={state}
          title={state}
          style={{
            width: 7,
            height: 7,
            boxSizing: "border-box",
            borderRadius: "50%",
            background: found ? colors.text : "transparent",
            border: `1.5px solid ${found ? colors.text : colors.textSubtle}`
          }}
        />
      )}
      {t("agent.claude")}
      {found === false ? (
        <span aria-hidden="true" style={{ color: colors.textMuted }}>
          {t("agent.claude.missing.short")}
        </span>
      ) : null}
    </span>
  )
}
