import { useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useBridge } from "../bridge/BridgeProvider"
import { CHAT_MODELS, modelName } from "../chat/models"
import { useAgents } from "../data/agents"
import { chatModelKey, useChatModel } from "../data/chat"
import { t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { colors, radius, target } from "../theme/tokens"

/**
 * The top bar's agent picker: "Claude Code", the only chat agent, with a dot for whether `claude`
 * is on the PATH, filled when found and hollow when not, with the state in words too (Screens 2);
 * and its dropdown, the model new sessions start on (#59). Sessions already made keep theirs.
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
        padding: "0 4px 0 10px",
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
      <ModelChoice />
    </span>
  )
}

/** The model for new sessions: shown at once when chosen, the stored one put back with the reason when the choice did not save. */
function ModelChoice() {
  const bridge = useBridge()
  const client = useQueryClient()
  const { data: model } = useChatModel()
  const [notice, setNotice] = useState<string>()
  if (model === undefined) return null
  const change = (next: string) => {
    client.setQueryData(chatModelKey, next)
    bridge.chatSetDefaultModel(next).then(
      () => setNotice(undefined),
      (e: unknown) => {
        client.setQueryData(chatModelKey, model)
        setNotice(t("agent.model.failed", { reason: reasonOf(e) }))
      }
    )
  }
  return (
    <>
      <select
        aria-label={t("agent.model.label")}
        title={notice ?? t("agent.model.label")}
        value={model}
        onChange={(e) => change(e.target.value)}
        style={{
          minHeight: target - 8,
          border: "none",
          borderLeft: `1px solid ${colors.border}`,
          borderRadius: 0,
          padding: "0 6px",
          background: "transparent",
          color: colors.text,
          font: "inherit",
          fontSize: 12
        }}
      >
        {CHAT_MODELS.some((m) => m.id === model) ? null : <option value={model}>{model}</option>}
        {CHAT_MODELS.map((m) => (
          <option key={m.id} value={m.id}>
            {modelName(m.id)}
          </option>
        ))}
      </select>
      {notice ? (
        <span role="alert" style={{ color: colors.textMuted }}>
          {notice}
        </span>
      ) : null}
    </>
  )
}
