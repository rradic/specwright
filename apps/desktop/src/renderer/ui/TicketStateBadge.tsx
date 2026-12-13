import type { TicketState } from "@specwright/core"
import type { CSSProperties } from "react"
import { type MessageKey, t } from "../i18n/t"
import { colors, statusColors } from "../theme/tokens"

const names: Record<TicketState, MessageKey> = {
  "not-ready": "ticket.state.notReady",
  blocked: "ticket.state.blocked",
  ready: "ticket.state.ready",
  "in-progress": "ticket.state.inProgress",
  failed: "ticket.state.failed",
  done: "ticket.state.done"
}

/** A ticket state's name, as a screen reader and the badge read it. */
export const ticketStateName = (state: TicketState): string => t(names[state])

/**
 * A ticket's state as its shape and its name (brief §3, Screens 2): Blocked a dashed circle, Ready
 * a ring, In progress a half-filled circle, Failed ✕, Done ✓; Not ready, which the brief's table
 * leaves out, a dashed circle in the subtle grey. Colour only repeats the shape.
 */
export function TicketStateBadge({ state }: { state: TicketState }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, color: colors.textMuted, flex: "0 0 auto" }}>
      <StateShape state={state} />
      {ticketStateName(state)}
    </span>
  )
}

function StateShape({ state }: { state: TicketState }) {
  const size: CSSProperties = { width: 11, height: 11, flex: "0 0 auto", boxSizing: "border-box", borderRadius: "50%" }
  if (state === "done" || state === "failed") {
    const color = statusColors[state]
    return (
      <span
        aria-hidden="true"
        style={{ ...size, border: `1.5px solid ${color}`, color, fontSize: 8, lineHeight: "8px", textAlign: "center", fontWeight: 700 }}
      >
        {state === "done" ? "✓" : "✕"}
      </span>
    )
  }
  const shape: Record<Exclude<TicketState, "done" | "failed">, CSSProperties> = {
    "not-ready": { border: `1.5px dashed ${colors.textSubtle}` },
    blocked: { border: `1.5px dashed ${statusColors.blocked}` },
    ready: { border: `1.5px solid ${statusColors.ready}` },
    "in-progress": {
      border: `1.5px solid ${statusColors.running}`,
      background: `linear-gradient(90deg, ${statusColors.running} 50%, transparent 50%)`
    }
  }
  return <span aria-hidden="true" style={{ ...size, ...shape[state] }} />
}
