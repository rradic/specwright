import { emptyPlan } from "@specwright/core"
import type { CSSProperties } from "react"
import type { RoundPlan } from "../../shared/bridge"
import { t } from "../i18n/t"
import { colors, radius } from "../theme/tokens"

/** Why an empty plan sends nothing, in words; `undefined` when a ticket goes (core's `emptyPlan`). */
export function emptyPlanText(plan: RoundPlan): string | undefined {
  const empty = emptyPlan(plan)
  return empty === undefined ? undefined : t(empty === "all-done" ? "build.plan.allDone" : "build.plan.nothingCanStart")
}

/**
 * A round plan (core's `RoundPlan`), read-only: "Goes now" with Touches and priority, "Waits" with
 * each ticket's reason (held back by the round, or not ready), and empty slots with why. An empty
 * plan says why instead: nothing can start (and what waits), or every ticket is done. `emptyId`
 * names that sentence, for a button it disables.
 */
export function PlanBody({ plan, emptyId }: { plan: RoundPlan; emptyId?: string }) {
  const empty = emptyPlan(plan)
  const waiting = plan.waiting ?? []
  return (
    <>
      {empty === undefined ? (
        <>
          <h2 style={heading}>{t("build.plan.goes")}</h2>
          <ul aria-label={t("build.plan.goes")} style={list}>
            {plan.goes.map(({ ticket, priority }) => (
              <li key={ticket.number} style={row}>
                <span>{t("build.plan.ticket", { ticket: ticket.number, title: ticket.title })}</span>
                <span style={muted}>{touchesText(ticket.touches)}</span>
                <span style={muted}>
                  {priority.unblocks === 0
                    ? t("build.plan.priority.none")
                    : t("build.plan.priority", { unblocks: priority.unblocks, chain: priority.chain })}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p id={emptyId} style={{ margin: "16px 0 0", fontSize: 13 }}>
          {emptyPlanText(plan)}
        </p>
      )}
      {plan.waits.length + waiting.length > 0 ? (
        <>
          <h2 style={heading}>{t("build.plan.waits")}</h2>
          <ul aria-label={t("build.plan.waits")} style={list}>
            {plan.waits.map(({ ticket, reason }) => (
              <li key={ticket.number} style={row}>
                <span>{t("build.plan.ticket", { ticket: ticket.number, title: ticket.title })}</span>
                <span style={muted}>{waitText(reason)}</span>
              </li>
            ))}
            {waiting.map(({ ticket, reasons }) => (
              <li key={ticket.number} style={row}>
                <span>{t("build.plan.ticket", { ticket: ticket.number, title: ticket.title })}</span>
                <span style={muted}>{reasons.map(frontierText).join("; ")}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {empty === undefined && plan.slots.free > 0 ? (
        <>
          <h2 style={heading}>{t("build.plan.slots", { free: plan.slots.free })}</h2>
          <ul aria-label={t("build.plan.slots", { free: plan.slots.free })} style={list}>
            {plan.slots.empty.map((reason) => (
              <li key={reason.kind} style={row}>
                <span style={muted}>{slotText(reason)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  )
}

/** Why a ticket waits for the round, in words (the round plan's reasons). */
function waitText(reason: RoundPlan["waits"][number]["reason"]): string {
  switch (reason.kind) {
    case "limit":
      return t("build.plan.wait.limit")
    case "runs-alone":
      return t("build.plan.wait.runsAlone")
    case "after-alone":
      return t("build.plan.wait.afterAlone", { ticket: reason.ticket })
    case "touches":
      return reason.clashes.map((c) => t("build.plan.wait.touches", { key: c.key, ticket: c.ticket })).join("; ")
  }
}

const touchesText = (touches: ReadonlySet<string> | undefined) =>
  touches === undefined || touches.size === 0 ? t("build.plan.touches.none") : t("build.plan.touches", { keys: [...touches].join(", ") })

function frontierText(reason: NonNullable<RoundPlan["waiting"]>[number]["reasons"][number]): string {
  switch (reason.kind) {
    case "not-ready":
      return t("build.plan.waiting.notReady")
    case "owned":
      return t("build.plan.waiting.owned", { owner: reason.owner })
    case "blocked":
      return t("build.plan.waiting.blocked", { blockers: reason.blockers.map((n) => `#${n}`).join(", ") })
    case "taken-over":
      return t("build.plan.waiting.takenOver")
  }
}

function slotText(reason: RoundPlan["slots"]["empty"][number]): string {
  switch (reason.kind) {
    case "exhausted":
      return t("build.plan.slot.exhausted")
    case "alone-going":
      return t("build.plan.slot.aloneGoing", { ticket: reason.ticket })
    case "alone-waiting":
      return t("build.plan.slot.aloneWaiting", { ticket: reason.ticket })
    case "touches":
      return t("build.plan.slot.touches", { tickets: reason.tickets.map((n) => `#${n}`).join(", ") })
  }
}

const muted: CSSProperties = { fontSize: 12, color: colors.textMuted }
const heading: CSSProperties = { margin: "16px 0 6px", fontSize: 12, fontWeight: 600, color: colors.textMuted, textTransform: "uppercase" }
const list: CSSProperties = { margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }
const row: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 12,
  alignItems: "baseline",
  padding: "6px 10px",
  borderRadius: radius.control,
  background: colors.surface,
  fontSize: 13
}
