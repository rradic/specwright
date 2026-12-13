import { useQuery, useQueryClient } from "@tanstack/react-query"
import { type CSSProperties, useEffect, useId, useRef, useState } from "react"
import type {
  ArtifactDecision,
  Chip,
  ChipChoices,
  PermissionMode,
  SessionBlock,
  SessionEvent,
  SessionRecord,
  SessionView
} from "../../shared/bridge"
import { ArtifactCard } from "../artifacts/ArtifactCard"
import { ArtifactPanel } from "../artifacts/ArtifactPanel"
import { ProposalCard, type ProposalOutcome } from "../artifacts/ProposalCard"
import { useArtifactPanel } from "../artifacts/store"
import { useBridge } from "../bridge/BridgeProvider"
import { chatSessionKey, useChatSession, useChipChoices } from "../data/chat"
import { t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { secondaryButton } from "../settings/buttons"
import { type TerminalLayout, TerminalPanel } from "../terminal/TerminalPanel"
import { colors, fonts, radius, target } from "../theme/tokens"
import { useUiStore } from "../ui/store"
import { ApprovalCard } from "./ApprovalCard"
import { useComposerInbox } from "./composerInbox"
import { CHAT_MODELS, modelName } from "./models"
import { useNewSession } from "./newSession"
import { ChatSidebar } from "./Sidebar"
import { TakeOverActions } from "./TakeOverActions"

type ToolCall = SessionBlock & { kind: "tool-call" }
type ToolResult = SessionBlock & { kind: "tool-result" }

/**
 * The Chat screen (spec #50, ticket #57): the active session at full height, and a right column
 * with the artifact panel (#61) above the terminal panel (#65), which never covers the session. Every
 * block comes from the session's stored events, so a reopened session shows what it showed.
 * Fullscreen, the artifact panel fills the screen.
 */
export function Chat() {
  const activeTab = useUiStore((s) => s.activeTab)
  const fullscreen = useArtifactPanel((s) => s.fullscreen)
  const session = activeTab?.kind === "session" ? activeTab.ref : undefined
  const [terminal, setTerminal] = useState<TerminalLayout>("normal")
  if (fullscreen) {
    return (
      <section aria-label={t("chat.artifacts.label")} style={{ ...slot, height: "100%", display: "flex", flexDirection: "column" }}>
        <ArtifactPanel />
      </section>
    )
  }
  return (
    <div style={{ height: "100%", display: "flex", minHeight: 0 }}>
      <ChatSidebar active={session} />
      <section aria-label={t("chat.label")} style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", minHeight: 0 }}>
        {session === undefined ? <NoSession /> : <SessionPane key={session} id={session} />}
      </section>
      <aside
        aria-label={t("chat.side.label")}
        style={{ width: 360, flex: "0 0 auto", display: "flex", flexDirection: "column", borderLeft: `1px solid ${colors.border}` }}
      >
        {terminal === "maximized" ? null : (
          <section aria-label={t("chat.artifacts.label")} style={{ ...slot, display: "flex", flexDirection: "column" }}>
            <ArtifactPanel />
          </section>
        )}
        <TerminalPanel layout={terminal} onLayout={setTerminal} session={session} />
      </aside>
    </div>
  )
}

/** No session tab is active: the one action is to start one, on the agent picker's model. */
function NoSession() {
  const newSession = useNewSession()
  const [notice, setNotice] = useState<string>()
  const start = async () => setNotice(await newSession())
  return (
    <div style={{ margin: "auto", display: "flex", flexDirection: "column", alignItems: "center", gap: 12, padding: 32 }}>
      <p style={{ margin: 0, color: colors.textMuted, fontSize: 13 }}>{t("chat.empty")}</p>
      <button type="button" onClick={() => void start()} style={primaryButton(false)}>
        {t("chat.new")}
      </button>
      {notice ? (
        <p role="alert" style={note}>
          {notice}
        </p>
      ) : null}
    </div>
  )
}

/** A session: its header, its blocks and the composer. A session without a project shows no chips (#63). */
export function SessionPane({ id }: { id: string }) {
  const { data, error } = useChatSession(id)
  if (data === undefined) {
    return <p style={{ ...note, padding: 24 }}>{error ? t("chat.notRead", { reason: reasonOf(error) }) : t("chat.loading")}</p>
  }
  return (
    <>
      <Header view={data} />
      <Transcript
        session={id}
        project={data.session.project}
        events={data.events}
        queued={data.status.queued}
        working={data.status.working}
      />
      <Composer id={id} working={data.status.working} project={data.session.project} mode={data.session.permissionMode} />
    </>
  )
}

/** The session's title, renamable, and whether the agent is working. */
function Header({ view }: { view: SessionView }) {
  const bridge = useBridge()
  const client = useQueryClient()
  const [editing, setEditing] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const { session, status } = view
  const title = session.title === "" ? t("chat.untitled") : session.title

  /** Shows the new title at once; a failed save puts the old one back with the reason. */
  const rename = (next: string) => {
    setEditing(undefined)
    const before = session
    const setSession = (s: SessionRecord) =>
      client.setQueryData<SessionView>(chatSessionKey(session.id), (v) => (v ? { ...v, session: s } : v))
    setSession({ ...session, title: next })
    bridge.chatRename({ session: session.id, title: next }).then(
      (saved) => {
        setNotice(undefined)
        setSession(saved)
      },
      (e: unknown) => {
        setSession(before)
        setNotice(t("chat.rename.failed", { reason: reasonOf(e) }))
      }
    )
  }

  return (
    <header style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 16px", borderBottom: `1px solid ${colors.border}` }}>
      {editing === undefined ? (
        <>
          <h1
            style={{
              margin: 0,
              fontSize: 15,
              fontWeight: 600,
              minWidth: 0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap"
            }}
          >
            {title}
          </h1>
          <button type="button" onClick={() => setEditing(session.title)} style={secondaryButton()}>
            {t("chat.rename")}
          </button>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const next = editing.trim()
            if (next === "" || next === session.title) setEditing(undefined)
            else rename(next)
          }}
          style={{ display: "flex", gap: 8, flex: 1 }}
        >
          <input
            aria-label={t("chat.rename.field")}
            value={editing}
            onChange={(e) => setEditing(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setEditing(undefined)
            }}
            style={{ ...field, flex: 1 }}
          />
          <button type="submit" style={secondaryButton()}>
            {t("chat.rename.save")}
          </button>
          <button type="button" onClick={() => setEditing(undefined)} style={secondaryButton()}>
            {t("chat.rename.cancel")}
          </button>
        </form>
      )}
      <span style={{ flex: 1 }} />
      {session.project === null ? <MakeProject session={session.id} onNotice={setNotice} /> : null}
      <TakeOverActions session={session} working={status.working} onNotice={setNotice} />
      <ModelPicker session={session.id} model={session.model} onFailure={setNotice} />
      {status.working ? (
        <span role="status" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: colors.textMuted }}>
          <WorkingDot />
          {t("chat.working")}
        </span>
      ) : null}
      {notice ? (
        <span role="alert" style={{ fontSize: 12, color: colors.textMuted }}>
          {notice}
        </span>
      ) : null}
    </header>
  )
}

/**
 * "Make a project from this session" (#63): picks a folder and opens its window, which runs
 * onboarding and then moves the session there with its files and history.
 */
function MakeProject({ session, onNotice }: { session: string; onNotice: (notice: string | undefined) => void }) {
  const bridge = useBridge()
  const [busy, setBusy] = useState(false)
  const start = async () => {
    setBusy(true)
    onNotice(undefined)
    try {
      const folder = await bridge.chooseFolder()
      if (folder === null) return
      await bridge.chatStartMove({ session, folder })
      onNotice(t("chat.move.started", { folder }))
    } catch (e) {
      onNotice(t("chat.move.notStarted", { reason: reasonOf(e) }))
    } finally {
      setBusy(false)
    }
  }
  return (
    <button type="button" disabled={busy} onClick={() => void start()} style={secondaryButton(busy)}>
      {t("chat.move.start")}
    </button>
  )
}

/** The blocks in order, each tool call folded with its result into one pill, then the queued messages. */
function Transcript({
  session,
  project,
  events,
  queued,
  working
}: {
  session: string
  project: string | null
  events: readonly SessionEvent[]
  queued: readonly string[]
  working: boolean
}) {
  const results = new Map<string, ToolResult>()
  const decisions = new Map<string, ArtifactDecision>()
  const outcomes = new Map<string, ProposalOutcome>()
  const carded = new Set<string>()
  const answers = new Map<string, (SessionBlock & { kind: "approval" })["answer"]>()
  for (const { block } of events) {
    if (block.kind === "approval") answers.set(block.id, block.answer)
    if (block.kind === "artifact") carded.add(block.id)
    if (block.kind === "tool-result") results.set(block.id, block)
    else if (block.kind === "artifact-decision") decisions.set(block.id, block.decision)
    else if (block.kind === "proposal-decision")
      outcomes.set(
        block.id,
        block.numbers === undefined ? { decision: block.decision } : { decision: block.decision, numbers: block.numbers }
      )
  }
  const list = useRef<HTMLDivElement>(null)
  const revealed = useUiStore((s) => s.revealedBlock)
  const [marked, setMarked] = useState<number>()
  // A search hit opened this session (#82): scroll to its block, or the first shown after it when it
  // has no block of its own (a file edit's call gives way to its card), mark it, and take the ask.
  useEffect(() => {
    if (revealed === undefined || revealed.session !== session || events.length === 0) return
    const blocks = [...(list.current?.querySelectorAll<HTMLElement>("[data-seq]") ?? [])]
    const at = blocks.find((b) => Number(b.dataset.seq) >= revealed.seq) ?? blocks.at(-1)
    at?.scrollIntoView({ block: "center" })
    setMarked(at === undefined ? undefined : Number(at.dataset.seq))
    useUiStore.getState().clearRevealedBlock()
  }, [revealed, session, events])
  const shown = (block: SessionBlock) => {
    if (block.kind === "artifact")
      return <ArtifactCard session={session} project={project} block={block} decision={decisions.get(block.id)} />
    // Only a project session has tracker tools, so only it holds proposals.
    if (block.kind === "proposal" && project !== null)
      return <ProposalCard session={session} project={project} block={block} outcome={outcomes.get(block.id)} />
    if (block.kind === "approval-request")
      return <ApprovalCard session={session} project={project} block={block} answer={answers.get(block.id)} working={working} />
    const result = block.kind === "tool-call" ? results.get(block.id) : undefined
    // A file edit that made its card (the card's id is the call's id) gives way to it; any other call stays a pill.
    if (block.kind === "tool-call" && carded.has(block.id)) return null
    return <Block block={block} result={result} />
  }
  return (
    <div
      ref={list}
      style={{ flex: 1, minHeight: 0, overflow: "auto", padding: "16px 20px", display: "flex", flexDirection: "column", gap: 10 }}
    >
      {events.map(({ seq, block }) => {
        const node = shown(block)
        return node === null ? null : (
          <div key={seq} data-seq={seq} aria-current={seq === marked ? "true" : undefined} style={blockAt(seq === marked)}>
            {node}
          </div>
        )
      })}
      {queued.length > 0 ? (
        <ul
          aria-label={t("chat.queued.label")}
          style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}
        >
          {queued.map((text, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the same text can be queued twice; its place is its identity
            <li key={i} style={{ ...userMessage, borderStyle: "dashed", color: colors.textMuted }}>
              <span style={{ display: "block", fontSize: 11, marginBottom: 4 }}>{t("chat.queued")}</span>
              {text}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

function Block({ block, result }: { block: SessionBlock; result: ToolResult | undefined }) {
  switch (block.kind) {
    case "attachment": {
      return <AttachmentChip block={block} />
    }
    case "user": {
      return <div style={userMessage}>{block.text}</div>
    }
    case "text": {
      return <div style={{ whiteSpace: "pre-wrap", fontSize: 13.5, lineHeight: 1.55 }}>{block.text}</div>
    }
    case "tool-call": {
      return <ToolPill call={block} result={result} />
    }
    case "tool-result":
    case "artifact":
    case "artifact-decision":
    case "proposal":
    case "proposal-decision":
    case "approval-request":
    case "approval":
      return null
    case "turn-end":
      if (block.reason === "done") return null
      return (
        <p style={{ ...note, fontStyle: "italic" }}>
          {block.reason === "interrupted" ? t("chat.turn.interrupted") : t("chat.turn.failed", { reason: block.message ?? "" })}
        </p>
      )
  }
}

/** What a call is about in a few words: the first text argument (a path, a command, a pattern). */
function callSummary(input: string): string {
  try {
    const parsed: unknown = JSON.parse(input)
    if (parsed && typeof parsed === "object") {
      const first = Object.values(parsed).find((v): v is string => typeof v === "string")
      if (first !== undefined) return first.split("\n")[0]?.slice(0, 80) ?? ""
    }
  } catch {
    // Not JSON: show nothing beside the tool's name.
  }
  return ""
}

/** A tool step, collapsed to its name and subject; opened, its full input and what it gave back. */
function ToolPill({ call, result }: { call: ToolCall; result: ToolResult | undefined }) {
  const [open, setOpen] = useState(false)
  const detail = useId()
  const state = result === undefined ? t("chat.tool.running") : result.isError ? t("chat.tool.failed") : t("chat.tool.done")
  const summary = callSummary(call.input)
  return (
    <div style={{ alignSelf: "flex-start", maxWidth: "100%" }}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={detail}
        aria-label={t("chat.tool.pill", { name: call.name, summary, state })}
        onClick={() => setOpen((o) => !o)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 8,
          minHeight: target,
          maxWidth: "100%",
          padding: "0 12px",
          borderRadius: 999,
          border: `1px solid ${colors.border}`,
          background: colors.surface,
          color: colors.text,
          font: "inherit",
          fontSize: 12.5
        }}
      >
        <span style={{ fontWeight: 600 }}>{call.name}</span>
        {summary ? (
          <span
            style={{ fontFamily: fonts.mono, color: colors.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
          >
            {summary}
          </span>
        ) : null}
        <span style={{ color: colors.textSubtle }}>{state}</span>
      </button>
      {open ? (
        <div id={detail} style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 6 }}>
          <pre style={code}>{call.input}</pre>
          {result === undefined ? null : <pre style={code}>{result.output}</pre>}
        </div>
      ) : null}
    </div>
  )
}

/** A chip's content as it was sent, above its message: collapsed to its label (marked auto when inclusion attached it), opened on click. */
function AttachmentChip({ block }: { block: SessionBlock & { kind: "attachment" } }) {
  const [open, setOpen] = useState(false)
  const detail = useId()
  return (
    <div style={{ alignSelf: "flex-end", maxWidth: "80%", display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6 }}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={detail}
        aria-label={t(block.auto ? "chat.chip.attachedAuto" : "chat.chip.attached", { label: block.label })}
        onClick={() => setOpen((o) => !o)}
        style={chipStyle}
      >
        <span aria-hidden="true">{t("chat.chip.mark")}</span>
        {block.label}
        {block.auto ? (
          <span aria-hidden="true" style={autoMark}>
            {t("chat.chip.auto")}
          </span>
        ) : null}
      </button>
      {open ? (
        <pre id={detail} style={{ ...code, alignSelf: "stretch" }}>
          {block.content}
        </pre>
      ) : null}
    </div>
  )
}

/** A chip in the composer: what it points at and the label it shows. */
interface PendingChip {
  readonly chip: Chip
  readonly label: string
}

const sameChip = (a: Chip, b: Chip) => JSON.stringify(a) === JSON.stringify(b)

/** What the attach menu offers, in order: each spec then its tickets, the ADRs, the glossary. */
function choicesOf(choices: ChipChoices): PendingChip[] {
  return [
    ...choices.specs.flatMap((spec) => [
      { chip: { kind: "spec", number: spec.number } as const, label: `#${spec.number} ${spec.title}` },
      ...spec.tickets.map((ticket) => ({
        chip: { kind: "ticket", number: ticket.number } as const,
        label: `#${ticket.number} ${ticket.title}`
      }))
    ]),
    ...choices.adrs.map((path) => ({ chip: { kind: "adr", path } as const, label: path })),
    ...(choices.glossary === undefined ? [] : [{ chip: { kind: "glossary" } as const, label: choices.glossary }])
  ]
}

/** The "/" menu's filter: what follows a leading "/" before any space; undefined when the text isn't a command being typed. */
const commandQuery = (text: string): string | undefined => /^\/(\S*)$/.exec(text)?.[1]

/** The skills and commands matching what follows "/", each with its description; choosing one fills the composer. */
function CommandMenu({
  session,
  query,
  highlight,
  onPick
}: {
  session: string
  query: string
  highlight: number
  onPick: (name: string) => void
}) {
  const commands = useCommands(session, query)
  if (commands.error) return <p style={menuNote}>{t("chat.commands.notRead", { reason: reasonOf(commands.error) })}</p>
  if (commands.matches === undefined) return <p style={menuNote}>{t("chat.commands.loading")}</p>
  if (commands.matches.length === 0) return <p style={menuNote}>{t("chat.commands.none")}</p>
  return (
    <div role="listbox" aria-label={t("chat.commands.label")} style={menu}>
      {commands.matches.map((c, i) => (
        <div
          key={c.name}
          role="option"
          tabIndex={-1}
          aria-selected={i === highlight}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(c.name)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onPick(c.name)
          }}
          style={{ ...menuItem, background: i === highlight ? colors.raised : "transparent" }}
        >
          <span style={{ fontFamily: fonts.mono, fontWeight: 600 }}>/{c.name}</span>
          <span style={{ color: colors.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {c.description}
          </span>
        </div>
      ))}
    </div>
  )
}

function useCommands(session: string, query: string | undefined) {
  const bridge = useBridge()
  const { data, error } = useQuery({
    queryKey: ["chatCommands", session],
    queryFn: () => bridge.chatCommands(session),
    enabled: query !== undefined
  })
  const matches = query === undefined ? undefined : data?.filter((c) => c.name.startsWith(query))
  return { matches, error }
}

/** The attach menu: everything the project offers as a chip, those already added left out. */
function AttachMenu({ project, added, onPick }: { project: string; added: readonly PendingChip[]; onPick: (chip: PendingChip) => void }) {
  const { data, error } = useChipChoices(project)
  if (error) return <p style={menuNote}>{t("chat.chips.notRead", { reason: reasonOf(error) })}</p>
  if (data === undefined) return <p style={menuNote}>{t("chat.chips.loading")}</p>
  const offered = choicesOf(data).filter((c) => !added.some((a) => sameChip(a.chip, c.chip)))
  if (offered.length === 0) return <p style={menuNote}>{t("chat.chips.none")}</p>
  return (
    <div role="menu" aria-label={t("chat.chips.menu")} style={menu}>
      {offered.map((c) => (
        <button
          key={JSON.stringify(c.chip)}
          type="button"
          role="menuitem"
          onClick={() => onPick(c)}
          style={{
            ...menuItem,
            border: "none",
            textAlign: "left",
            font: "inherit",
            color: colors.text,
            paddingLeft: c.chip.kind === "ticket" ? 24 : 10
          }}
        >
          {c.label}
        </button>
      ))}
    </div>
  )
}

/**
 * The message field with Send, and Stop while the agent works; a message sent during a turn waits
 * for it. "/" opens the skills and commands; in a project, Attach adds chips whose content is read
 * when the message is sent.
 */
function Composer({ id, working, project, mode }: { id: string; working: boolean; project: string | null; mode: PermissionMode }) {
  const bridge = useBridge()
  const [text, setText] = useState("")
  const [chips, setChips] = useState<readonly PendingChip[]>([])
  const [attaching, setAttaching] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const [dismissed, setDismissed] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const input = useRef<HTMLTextAreaElement>(null)
  // Terminal output ⌘I sent this session (#66) joins the chips, unsent, and the cursor comes here to ask about it.
  const waiting = useComposerInbox((s) => s.waiting[id]?.length ?? 0)
  useEffect(() => {
    if (waiting === 0) return
    const arrived = useComposerInbox.getState().take(id)
    setChips((all) => [
      ...all,
      ...arrived.filter((chip) => !all.some((a) => sameChip(a.chip, chip))).map((chip) => ({ chip, label: chip.label }))
    ])
    input.current?.focus()
  }, [waiting, id])
  // A skill the command palette started this session with (#84): typed, not sent.
  const draft = useComposerInbox((s) => s.drafts[id])
  useEffect(() => {
    if (draft === undefined) return
    const typed = useComposerInbox.getState().takeDraft(id)
    if (typed === undefined) return
    setText(typed)
    input.current?.focus()
  }, [draft, id])
  const empty = text.trim() === ""
  const query = dismissed === text ? undefined : commandQuery(text)
  const commands = useCommands(id, query)
  const pickCommand = (name: string) => {
    setText(`/${name} `)
    setHighlight(0)
  }
  const send = () => {
    if (empty) return
    const message = text
    const attached = chips
    setText("")
    setChips([])
    const payload =
      attached.length === 0 ? { session: id, text: message } : { session: id, text: message, chips: attached.map((c) => c.chip) }
    bridge.chatSend(payload).then(
      () => setNotice(undefined),
      (e: unknown) => {
        setText(message)
        setChips(attached)
        setNotice(t("chat.send.failed", { reason: reasonOf(e) }))
      }
    )
  }
  const stop = () => {
    bridge.chatInterrupt(id).catch((e: unknown) => setNotice(t("chat.stop.failed", { reason: reasonOf(e) })))
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
      style={{ display: "flex", flexDirection: "column", gap: 8, padding: "10px 16px 14px", borderTop: `1px solid ${colors.border}` }}
    >
      {query === undefined ? null : <CommandMenu session={id} query={query} highlight={highlight} onPick={pickCommand} />}
      {attaching && project !== null ? (
        <AttachMenu
          project={project}
          added={chips}
          onPick={(chip) => {
            setChips((c) => [...c, chip])
            setAttaching(false)
          }}
        />
      ) : null}
      {chips.length > 0 ? (
        <ul
          aria-label={t("chat.chips.label")}
          style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: 6 }}
        >
          {chips.map((c) => (
            <li key={JSON.stringify(c.chip)} style={chipStyle}>
              {c.label}
              <button
                type="button"
                aria-label={t("chat.chips.remove", { label: c.label })}
                onClick={() => setChips((all) => all.filter((a) => !sameChip(a.chip, c.chip)))}
                style={{ border: "none", background: "transparent", color: colors.textMuted, font: "inherit", minWidth: 32, minHeight: 32 }}
              >
                {t("chat.chips.removeMark")}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <textarea
        ref={input}
        aria-label={t("chat.composer.label")}
        placeholder={t(working ? "chat.composer.placeholder.working" : "chat.composer.placeholder")}
        value={text}
        rows={3}
        onChange={(e) => {
          setText(e.target.value)
          setHighlight(0)
        }}
        onKeyDown={(e) => {
          const matches = commands.matches ?? []
          if (matches.length > 0) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault()
              const step = e.key === "ArrowDown" ? 1 : -1
              setHighlight((h) => (h + step + matches.length) % matches.length)
              return
            }
            const picked = matches[highlight]
            if ((e.key === "Enter" || e.key === "Tab") && picked !== undefined) {
              e.preventDefault()
              pickCommand(picked.name)
              return
            }
          }
          if (e.key === "Escape" && query !== undefined) setDismissed(text)
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault()
            send()
          }
        }}
        style={{ ...field, resize: "vertical", minHeight: 64, padding: 10 }}
      />
      <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "flex-end" }}>
        <ModePicker session={id} mode={mode} onFailure={setNotice} />
        {project === null ? null : (
          <button
            type="button"
            aria-expanded={attaching}
            onClick={() => setAttaching((a) => !a)}
            style={{ ...secondaryButton(), marginRight: "auto" }}
          >
            {t("chat.chips.attach")}
          </button>
        )}
        {notice ? (
          <span role="alert" style={{ ...note, marginRight: "auto" }}>
            {notice}
          </span>
        ) : null}
        {working ? (
          <button type="button" onClick={stop} style={secondaryButton()}>
            {t("chat.stop")}
          </button>
        ) : null}
        <button type="submit" disabled={empty} title={empty ? t("chat.send.disabled") : undefined} style={primaryButton(empty)}>
          {t("chat.send")}
        </button>
      </div>
    </form>
  )
}

const MODES: readonly { readonly mode: PermissionMode; readonly label: Parameters<typeof t>[0] }[] = [
  { mode: "default", label: "chat.mode.default" },
  { mode: "acceptEdits", label: "chat.mode.acceptEdits" },
  { mode: "plan", label: "chat.mode.plan" }
]

/** The session's permission mode (#58), stored on the session; there is no bypass mode. A change shows at once and is rolled back on a failure. */
function ModePicker({ session, mode, onFailure }: { session: string; mode: PermissionMode; onFailure: (notice: string) => void }) {
  const bridge = useBridge()
  const client = useQueryClient()
  const setMode = (next: PermissionMode) =>
    client.setQueryData<SessionView>(chatSessionKey(session), (v) => (v ? { ...v, session: { ...v.session, permissionMode: next } } : v))
  const change = (next: PermissionMode) => {
    const before = mode
    setMode(next)
    bridge.chatSetMode({ session, mode: next }).catch((e: unknown) => {
      setMode(before)
      onFailure(t("chat.mode.failed", { reason: reasonOf(e) }))
    })
  }
  return (
    <select
      aria-label={t("chat.mode.label")}
      value={mode}
      onChange={(e) => change(e.target.value as PermissionMode)}
      style={{ ...field, marginRight: "auto" }}
    >
      {MODES.map((m) => (
        <option key={m.mode} value={m.mode}>
          {t(m.label)}
        </option>
      ))}
    </select>
  )
}

/**
 * The session's own model (#59), changed for its next response on; a change shows at once and is
 * rolled back on a failure. A session stored without one runs Claude Code's default.
 */
function ModelPicker({ session, model, onFailure }: { session: string; model: string | undefined; onFailure: (notice: string) => void }) {
  const bridge = useBridge()
  const client = useQueryClient()
  const setModel = (next: string | undefined) =>
    client.setQueryData<SessionView>(chatSessionKey(session), (v) => {
      if (v === undefined) return v
      const { model: _, ...rest } = v.session
      return { ...v, session: next === undefined ? rest : { ...rest, model: next } }
    })
  const change = (next: string) => {
    const before = model
    setModel(next)
    bridge.chatSetModel({ session, model: next }).then(
      (saved) => client.setQueryData<SessionView>(chatSessionKey(session), (v) => (v ? { ...v, session: saved } : v)),
      (e: unknown) => {
        setModel(before)
        onFailure(t("chat.model.failed", { reason: reasonOf(e) }))
      }
    )
  }
  const known = model !== undefined && CHAT_MODELS.some((m) => m.id === model)
  return (
    <select aria-label={t("chat.model.label")} value={model ?? ""} onChange={(e) => change(e.target.value)} style={field}>
      {known ? null : <option value={model ?? ""}>{model === undefined ? t("chat.model.agentDefault") : model}</option>}
      {CHAT_MODELS.map((m) => (
        <option key={m.id} value={m.id}>
          {modelName(m.id)}
        </option>
      ))}
    </select>
  )
}

/** A dot whose ring with a filled centre marks "working", beside the word. */
function WorkingDot() {
  return (
    <span
      aria-hidden="true"
      style={{
        width: 8,
        height: 8,
        boxSizing: "border-box",
        borderRadius: "50%",
        border: `1.5px solid ${colors.text}`,
        background: `radial-gradient(${colors.text} 35%, transparent 40%)`
      }}
    />
  )
}

/** A transcript block's frame; the one a search hit opened at is outlined (#82). */
const blockAt = (marked: boolean): CSSProperties => ({
  display: "flex",
  flexDirection: "column",
  ...(marked ? { outline: `1px solid ${colors.accent}`, outlineOffset: 4, borderRadius: radius.item } : {})
})

export function primaryButton(disabled: boolean): CSSProperties {
  return {
    minHeight: target,
    padding: "0 14px",
    border: "none",
    borderRadius: radius.control,
    background: disabled ? colors.raised : colors.accent,
    color: disabled ? colors.textSubtle : colors.onAccent,
    fontWeight: 600,
    cursor: disabled ? "not-allowed" : "pointer",
    font: "inherit"
  }
}

/** The "auto" mark of a chip inclusion attached (#77). */
const autoMark: CSSProperties = {
  padding: "1px 6px",
  borderRadius: 999,
  border: `1px solid ${colors.border}`,
  color: colors.textMuted,
  fontSize: 11
}

const chipStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  minHeight: 32,
  padding: "0 10px",
  borderRadius: 999,
  border: `1px solid ${colors.border}`,
  background: colors.surface,
  color: colors.text,
  font: "inherit",
  fontSize: 12.5
}
const menu: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  maxHeight: 240,
  overflow: "auto",
  padding: 4,
  borderRadius: radius.control,
  border: `1px solid ${colors.border}`,
  background: colors.surface
}
const menuItem: CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  gap: 10,
  minHeight: target,
  padding: "0 10px",
  borderRadius: radius.control,
  background: "transparent",
  cursor: "pointer",
  fontSize: 13
}
const menuNote: CSSProperties = { margin: 0, fontSize: 12.5, color: colors.textMuted, padding: "4px 0" }
const slot: CSSProperties = { flex: 1, minHeight: 0, overflow: "auto", padding: 16 }
const note: CSSProperties = { margin: 0, fontSize: 12.5, color: colors.textMuted }
const field: CSSProperties = {
  minHeight: target,
  padding: "0 10px",
  borderRadius: radius.control,
  border: `1px solid ${colors.border}`,
  background: colors.surface,
  color: colors.text,
  font: "inherit",
  fontSize: 13
}
const userMessage: CSSProperties = {
  alignSelf: "flex-end",
  maxWidth: "80%",
  padding: "8px 12px",
  borderRadius: radius.item,
  border: `1px solid ${colors.border}`,
  background: colors.raised,
  whiteSpace: "pre-wrap",
  fontSize: 13.5
}
const code: CSSProperties = {
  margin: 0,
  padding: 10,
  maxHeight: 240,
  overflow: "auto",
  borderRadius: radius.control,
  background: colors.surface,
  border: `1px solid ${colors.border}`,
  fontFamily: fonts.mono,
  fontSize: 12,
  whiteSpace: "pre-wrap"
}
