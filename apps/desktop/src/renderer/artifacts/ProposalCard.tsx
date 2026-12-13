import { lineDiff } from "@specwright/core"
import { type CSSProperties, useState } from "react"
import type { ArtifactDecision, Proposal, ProposedTicket, PublishFailure, SessionBlock } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { useOverview } from "../data/overview"
import { t } from "../i18n/t"
import { secondaryButton } from "../settings/buttons"
import { colors, fonts, radius } from "../theme/tokens"
import { DiffView } from "./DiffView"
import { Markdown } from "./Markdown"
import { useArtifactPanel } from "./store"

/** What the human made of a proposal: published or saved with the numbers it made, or discarded. */
export interface ProposalOutcome {
  readonly decision: ArtifactDecision
  readonly numbers?: readonly number[]
}

const refs = (numbers: readonly number[]) => numbers.map((n) => `#${n}`).join(", ")

/** The sentence for a publish that failed and was rolled back; only the underlying error is the service's own text. */
function failureText(f: PublishFailure): string {
  if (f.kind === "cycle") return t("proposal.failure.cycle")
  return [
    t("proposal.failure.create", { title: f.title, error: f.error }),
    f.takenBack.length === 0 && f.left.length === 0 ? t("proposal.failure.nothingCreated") : "",
    f.takenBack.length > 0 ? t("proposal.failure.takenBack", { numbers: refs(f.takenBack) }) : "",
    f.left.length > 0 ? t("proposal.failure.left", { numbers: refs(f.left) }) : ""
  ]
    .filter((x) => x !== "")
    .join(" ")
}

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

function titleOf(proposal: Proposal): string {
  switch (proposal.kind) {
    case "spec":
      return t("proposal.spec.title", { title: proposal.title })
    case "edit":
      return t("proposal.edit.title", { number: proposal.number, title: proposal.title })
    case "tickets":
      return t("proposal.tickets.title", { spec: proposal.spec, title: proposal.specTitle })
  }
}

/**
 * A spec, tickets or an edit the agent proposed through a tracker tool (ADR 0007, #62). Nothing is
 * written until the human accepts it: "Accept and save to GitHub" ("…to disk" on the local source)
 * for a spec or an edit, "Publish" on the tickets' confirmation card. An edit refused because the
 * item changed since the agent read it shows theirs with Overwrite / Load theirs; a publish that
 * failed and was rolled back says why and can be tried again. Discard drops it.
 */
export function ProposalCard({
  session,
  project,
  block,
  outcome: stored
}: {
  session: string
  project: string
  block: SessionBlock & { kind: "proposal" }
  outcome: ProposalOutcome | undefined
}) {
  const bridge = useBridge()
  const openPanel = useArtifactPanel((s) => s.open)
  const overview = useOverview(project).data
  const source = overview?.ok ? overview.overview.source : undefined
  const { proposal } = block
  // What the human just chose shows at once; it gives way to the stored outcome, or is rolled back.
  const [chosen, setChosen] = useState<ProposalOutcome>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string>()
  const [conflict, setConflict] = useState<{ readonly theirs: string; readonly hash: string }>()
  const outcome = stored ?? chosen
  const tickets = proposal.kind === "tickets"
  const state =
    outcome === undefined
      ? t("proposal.state.undecided")
      : outcome.decision === "discarded"
        ? t("proposal.state.discarded")
        : t(tickets ? "proposal.state.published" : "proposal.state.saved")

  const accept = async (hash?: string) => {
    setNotice(undefined)
    setBusy(true)
    try {
      const result = await bridge.chatAcceptProposal(hash === undefined ? { session, id: block.id } : { session, id: block.id, hash })
      if (result.ok) {
        setConflict(undefined)
        setChosen({ decision: "accepted", numbers: result.numbers })
      } else if ("conflict" in result) setConflict(result.conflict)
      else setNotice(t("proposal.notPublished", { reason: failureText(result.failure) }))
    } catch (e) {
      setNotice(t(tickets ? "proposal.notPublished" : "proposal.notSaved", { reason: reasonOf(e) }))
    } finally {
      setBusy(false)
    }
  }
  const discard = async () => {
    setNotice(undefined)
    setChosen({ decision: "discarded" })
    try {
      await bridge.chatDiscardProposal({ session, id: block.id })
      return true
    } catch (e) {
      setChosen(undefined)
      setNotice(t("proposal.notDiscarded", { reason: reasonOf(e) }))
      return false
    }
  }
  const loadTheirs = async () => {
    if (proposal.kind === "edit" && (await discard())) openPanel({ kind: "item", number: proposal.number })
  }

  const acceptLabel = tickets
    ? t("proposal.publish")
    : t(source === "github" ? "proposal.accept.github" : source === "local" ? "proposal.accept.local" : "proposal.accept.unknown")
  const title = titleOf(proposal)
  return (
    <article aria-label={t("proposal.label", { title, state })} style={card}>
      <header style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>{title}</span>
        {outcome === undefined ? null : <span style={badge}>{state}</span>}
        <span style={{ flex: 1 }} />
        {outcome !== undefined || conflict !== undefined ? null : busy ? (
          <span style={note}>{t(tickets ? "proposal.publishing" : "proposal.saving")}</span>
        ) : (
          <>
            <button type="button" onClick={() => void discard()} style={secondaryButton()}>
              {t("proposal.discard")}
            </button>
            <button type="button" onClick={() => void accept()} style={secondaryButton()}>
              {acceptLabel}
            </button>
          </>
        )}
      </header>
      {outcome?.decision === "accepted" && outcome.numbers !== undefined ? (
        <p style={note}>{t(tickets ? "proposal.published" : "proposal.saved", { numbers: refs(outcome.numbers) })}</p>
      ) : null}
      {outcome?.decision === "discarded" ? null : <Body proposal={proposal} />}
      {conflict === undefined || proposal.kind !== "edit" ? null : (
        <section
          aria-label={t("proposal.conflict.title", { number: proposal.number })}
          style={{ display: "flex", flexDirection: "column", gap: 8 }}
        >
          <h3 style={{ margin: 0, fontSize: 13 }}>{t("proposal.conflict.title", { number: proposal.number })}</h3>
          <p style={note}>{t("proposal.conflict.explain")}</p>
          <DiffView lines={lineDiff(conflict.theirs, proposal.body)} label={t("proposal.conflict.diff")} />
          {busy ? (
            <span style={note}>{t("proposal.saving")}</span>
          ) : (
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" onClick={() => void accept(conflict.hash)} style={secondaryButton()}>
                {t("proposal.conflict.overwrite")}
              </button>
              <button type="button" onClick={() => void loadTheirs()} style={secondaryButton()}>
                {t("proposal.conflict.loadTheirs")}
              </button>
            </div>
          )}
        </section>
      )}
      {notice ? (
        <p role="alert" style={note}>
          {notice}
        </p>
      ) : null}
    </article>
  )
}

function Body({ proposal }: { proposal: Proposal }) {
  switch (proposal.kind) {
    case "spec":
      return (
        <div style={preview}>
          <Markdown text={proposal.body} />
        </div>
      )
    case "edit":
      return <DiffView lines={lineDiff(proposal.before, proposal.body).filter((l) => l.kind !== "same")} />
    case "tickets":
      return (
        <>
          <ol aria-label={t("proposal.tickets.list")} style={list}>
            {proposal.tickets.map((ticket, i) => (
              <TicketRow key={ticket.title + String(i)} place={i + 1} ticket={ticket} />
            ))}
          </ol>
          <BlockerGraph tickets={proposal.tickets} />
        </>
      )
  }
}

function TicketRow({ place, ticket }: { place: number; ticket: ProposedTicket }) {
  const blockers = [
    ...ticket.blockedBy.map((n) => t("proposal.graph.existing", { number: n })),
    ...ticket.blockedByProposed.map((p) => t("proposal.tickets.proposedRef", { place: p }))
  ]
  return (
    <li style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <span style={{ fontSize: 13, fontWeight: 500 }}>{t("proposal.tickets.ticket", { place, title: ticket.title })}</span>
      <span style={note}>
        {blockers.length === 0 ? t("proposal.tickets.noBlockers") : t("proposal.tickets.blockedBy", { blockers: blockers.join(", ") })}
      </span>
      {ticket.warnings.length === 0 ? null : (
        <ul aria-label={t("proposal.tickets.warnings")} style={{ margin: 0, paddingLeft: 16 }}>
          {ticket.warnings.map((w) => (
            <li key={w} style={{ ...note, color: colors.text }}>
              {w}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

const NODE_W = 44
const NODE_H = 24
const GAP_X = 28
const GAP_Y = 10

/**
 * The proposal's blockers as a small graph: existing blockers in the first column, then each
 * proposed ticket one column right of its furthest proposed blocker, an arrow from blocker to
 * blocked. Its label reads the same edges for a screen reader.
 */
export function BlockerGraph({ tickets }: { tickets: readonly ProposedTicket[] }) {
  const existing = [...new Set(tickets.flatMap((tk) => tk.blockedBy))].sort((a, b) => a - b)
  const offset = existing.length > 0 ? 1 : 0
  const depth = new Map<number, number>()
  const depthOf = (place: number, seen: ReadonlySet<number> = new Set()): number => {
    const known = depth.get(place)
    if (known !== undefined) return known
    const blockers = (tickets[place - 1]?.blockedByProposed ?? []).filter((p) => !seen.has(p))
    const d = blockers.length === 0 ? 0 : 1 + Math.max(...blockers.map((p) => depthOf(p, new Set([...seen, place]))))
    depth.set(place, d)
    return d
  }
  const columns: string[][] = []
  const at = new Map<string, { x: number; y: number }>()
  const place = (key: string, column: number) => {
    const col = columns[column] ?? []
    columns[column] = col
    at.set(key, { x: column * (NODE_W + GAP_X), y: col.length * (NODE_H + GAP_Y) })
    col.push(key)
  }
  for (const n of existing) place(`e${n}`, 0)
  tickets.forEach((_, i) => {
    place(`p${i + 1}`, depthOf(i + 1) + offset)
  })
  const label = (key: string) => (key.startsWith("e") ? t("proposal.graph.existing", { number: Number(key.slice(1)) }) : key.slice(1))
  const edges = tickets.flatMap((tk, i) => [
    ...tk.blockedBy.map((n) => ({ from: `e${n}`, to: `p${i + 1}` })),
    ...tk.blockedByProposed.map((p) => ({ from: `p${p}`, to: `p${i + 1}` }))
  ])
  const described =
    edges.length === 0
      ? t("proposal.graph.none")
      : t("proposal.graph.label", {
          edges: edges.map((e) => t("proposal.graph.edge", { blocked: label(e.to), blocker: label(e.from) })).join("; ")
        })
  const width = Math.max(1, columns.length) * (NODE_W + GAP_X) - GAP_X
  const height = Math.max(1, ...columns.map((c) => c.length)) * (NODE_H + GAP_Y) - GAP_Y
  return (
    <svg role="img" aria-label={described} width={width + 8} height={height + 8} style={{ display: "block" }}>
      <defs>
        <marker id="proposal-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0,0 L8,4 L0,8 z" fill={colors.textSubtle} />
        </marker>
      </defs>
      <g transform="translate(4 4)">
        {edges.map((e) => {
          const from = at.get(e.from)
          const to = at.get(e.to)
          if (!from || !to) return null
          return (
            <line
              key={`${e.from}-${e.to}`}
              x1={from.x + NODE_W}
              y1={from.y + NODE_H / 2}
              x2={to.x}
              y2={to.y + NODE_H / 2}
              stroke={colors.textSubtle}
              markerEnd="url(#proposal-arrow)"
            />
          )
        })}
        {[...at].map(([key, { x, y }]) => (
          <g key={key} transform={`translate(${x} ${y})`}>
            <rect
              width={NODE_W}
              height={NODE_H}
              rx={4}
              fill={key.startsWith("e") ? "transparent" : colors.raised}
              stroke={colors.border}
              strokeDasharray={key.startsWith("e") ? "3 2" : undefined}
            />
            <text x={NODE_W / 2} y={NODE_H / 2 + 4} textAnchor="middle" fontSize={11} fontFamily={fonts.mono} fill={colors.text}>
              {label(key)}
            </text>
          </g>
        ))}
      </g>
    </svg>
  )
}

const card: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: 10,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.item,
  background: colors.surface
}
const badge: CSSProperties = {
  fontSize: 11.5,
  padding: "1px 8px",
  borderRadius: 999,
  border: `1px solid ${colors.border}`,
  color: colors.textMuted
}
const note: CSSProperties = { margin: 0, fontSize: 12.5, color: colors.textMuted }
const preview: CSSProperties = { maxHeight: 240, overflow: "auto", padding: "0 4px" }
const list: CSSProperties = { margin: 0, paddingLeft: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }
