import { hasLiveRunOn } from "@specwright/core"
import { useEffect, useState } from "react"
import type { LiveRun, OverviewUpdate, SessionListItem, SpecSummary, Tab } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { useLiveRuns } from "../data/build"
import { useChatSessions } from "../data/chat"
import { useOverview } from "../data/overview"
import { t } from "../i18n/t"
import { colors, fonts, radius, target } from "../theme/tokens"
import { tabKey, type UiState, useUiStore } from "../ui/store"
import { changeTabs } from "./changeTabs"

/** A tab's context state, each with its own dot shape and text label, in neutral colours: never a chosen colour, never a status colour. */
type TabState = "open" | "closed" | "settingUp" | "working" | "idle" | "runLive" | "noRunLive" | "unknown"

const stateLabel = {
  open: "shell.tab.state.open",
  working: "shell.tab.state.working",
  idle: "shell.tab.state.idle",
  closed: "shell.tab.state.closed",
  settingUp: "shell.tab.state.settingUp",
  runLive: "shell.tab.state.runLive",
  noRunLive: "shell.tab.state.noRunLive",
  unknown: "shell.tab.state.unknown"
} as const

const specsOf = (read: OverviewUpdate | undefined): readonly SpecSummary[] | undefined => (read?.ok ? read.overview.specs : undefined)

/** What a tab shows as its title and dot, from the project's specs as the engine last read them and its sessions. */
function describeTab(
  tab: Tab,
  specs: readonly SpecSummary[] | undefined,
  sessions?: readonly SessionListItem[],
  live?: readonly LiveRun[]
): { title: string; state: TabState } {
  if (tab.kind === "onboarding") return { title: t("shell.tab.onboarding"), state: "settingUp" }
  if (tab.kind === "session") {
    const item = sessions?.find((s) => s.session.id === tab.ref)
    if (item === undefined) return { title: t("chat.untitled"), state: "unknown" }
    return { title: item.session.title === "" ? t("chat.untitled") : item.session.title, state: item.status.working ? "working" : "idle" }
  }
  if (tab.kind === "run") {
    const running = live === undefined ? undefined : hasLiveRunOn(live, Number(tab.ref))
    return { title: t("shell.tab.build", { spec: tab.ref }), state: running === undefined ? "unknown" : running ? "runLive" : "noRunLive" }
  }
  const spec = specs?.find((s) => String(s.number) === tab.ref)
  if (spec === undefined) return { title: t("shell.tab.specNumber", { number: tab.ref }), state: "unknown" }
  return { title: t("shell.tab.spec", { number: spec.number, title: spec.title }), state: spec.open ? "open" : "closed" }
}

/**
 * A set-up project's tabs (#47): its saved tabs restored on open, "+" opening a spec from the
 * tracker, × closing one. Every change is saved at once; a failed save puts back the saved tabs
 * with a notice saying why (CODING_STANDARDS, Actions 1).
 */
function ProjectTabs({ project }: { project: string }) {
  const bridge = useBridge()
  const { data: read } = useOverview(project)
  const specs = specsOf(read)
  const { data: sessions } = useChatSessions(project)
  const { data: live } = useLiveRuns(project)
  const tabs = useUiStore((s) => s.tabs)
  const activeTab = useUiStore((s) => s.activeTab)
  const restoreTabs = useUiStore((s) => s.restoreTabs)
  const [picking, setPicking] = useState(false)
  const [notice, setNotice] = useState<string>()
  useEffect(() => {
    let live = true
    useUiStore.setState({ tabsChanged: false })
    void bridge.tabs(project).then(
      (saved) => {
        if (live && !useUiStore.getState().tabsChanged) restoreTabs(saved)
      },
      (e: unknown) => {
        if (live) setNotice(t("shell.tabs.notRead", { reason: reasonOf(e) }))
      }
    )
    return () => {
      live = false
    }
  }, [bridge, project, restoreTabs])

  /** Applies a change to the tabs and saves them, with a notice if the save fails. */
  const change = (apply: (s: UiState) => void) => {
    void changeTabs(bridge, project, apply).then((e) => {
      setNotice(e === undefined ? undefined : t("shell.tabs.notSaved", { reason: reasonOf(e) }))
    })
  }

  return (
    <>
      <div role="tablist" aria-label={t("shell.tabs.label")} style={{ display: "flex", alignItems: "center", gap: 4, minWidth: 0 }}>
        {tabs.map((tab) => (
          <TabItem
            key={tabKey(tab)}
            {...describeTab(tab, specs, sessions, live)}
            selected={tabKey(tab) === tabKey(activeTab)}
            onSelect={() => change((s) => s.openTab(tab))}
            onClose={() => change((s) => s.closeTab(tab))}
          />
        ))}
      </div>
      <div style={{ position: "relative" }}>
        <button
          type="button"
          aria-label={t("shell.tabs.open")}
          title={t("shell.tabs.open")}
          aria-expanded={picking}
          onClick={() => setPicking((p) => !p)}
          style={iconButton}
        >
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M7 2v10M2 7h10" />
          </svg>
        </button>
        {picking ? (
          <SpecPicker
            read={read}
            onPick={(spec) => {
              setPicking(false)
              change((s) => s.openTab({ kind: "spec", ref: String(spec) }))
            }}
            onDismiss={() => setPicking(false)}
          />
        ) : null}
      </div>
      {notice ? (
        <span role="alert" style={{ fontSize: 12, color: colors.textMuted, whiteSpace: "nowrap" }}>
          {notice}
        </span>
      ) : null}
    </>
  )
}

/** Onboarding's one tab, while the project has no `project.yaml`: nothing to pick or close yet. */
function OnboardingTab() {
  return (
    <div role="tablist" aria-label={t("shell.tabs.label")} style={{ display: "flex", alignItems: "center" }}>
      <TabItem {...describeTab({ kind: "onboarding", ref: "" }, undefined)} selected />
    </div>
  )
}

/** The tabs of the window's project: onboarding's alone until it is set up, then its own. */
export function WindowTabs({ project, setUp }: { project: string; setUp: boolean }) {
  return setUp ? <ProjectTabs project={project} /> : <OnboardingTab />
}

/** The active tab's lane in the status bar: a spec's lane as the engine names it; nothing for other tabs. */
export function TabLane({ project }: { project: string }) {
  const activeTab = useUiStore((s) => s.activeTab)
  if (activeTab?.kind !== "spec") return null
  return <SpecLane project={project} spec={activeTab.ref} />
}

function SpecLane({ project, spec }: { project: string; spec: string }) {
  const { data: read } = useOverview(project)
  const lane = specsOf(read)?.find((s) => String(s.number) === spec)?.lane
  if (lane === undefined) return null
  return (
    <span style={{ display: "inline-flex", gap: 6 }}>
      <span>{t("shell.statusBar.lane")}</span>
      <span style={{ fontFamily: fonts.mono, color: colors.text }}>{lane}</span>
    </span>
  )
}

function TabItem({
  title,
  state,
  selected,
  onSelect,
  onClose
}: {
  title: string
  state: TabState
  selected: boolean
  onSelect?: () => void
  onClose?: () => void
}) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        minWidth: 0,
        borderRadius: radius.control,
        background: selected ? colors.raised : "transparent",
        color: selected ? colors.text : colors.textMuted
      }}
    >
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        aria-label={t("shell.tab.name", { title, state: t(stateLabel[state]) })}
        onClick={onSelect}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 8,
          minHeight: target,
          minWidth: 0,
          padding: "0 6px 0 10px",
          border: 0,
          background: "transparent",
          color: "inherit",
          fontSize: 12.5
        }}
      >
        <StateDot state={state} />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 200 }}>{title}</span>
      </button>
      {onClose ? (
        <button
          type="button"
          aria-label={t("shell.tab.close", { title })}
          title={t("shell.tab.close", { title })}
          onClick={onClose}
          style={iconButton}
        >
          <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M2 2l6 6M8 2l-6 6" />
          </svg>
        </button>
      ) : null}
    </span>
  )
}

/** The dot's shape names the state; its label is in the tab's name and tooltip. */
function StateDot({ state }: { state: TabState }) {
  const base = { width: 8, height: 8, borderRadius: "50%", boxSizing: "border-box", flex: "0 0 auto" } as const
  const shape = {
    open: { border: `1.5px solid ${colors.text}` },
    closed: { background: colors.textSubtle },
    settingUp: { border: `1.5px solid ${colors.text}`, background: `linear-gradient(90deg, ${colors.text} 50%, transparent 50%)` },
    working: { border: `1.5px solid ${colors.text}`, background: `radial-gradient(${colors.text} 35%, transparent 40%)` },
    idle: { border: `1.5px solid ${colors.textSubtle}` },
    // The dot a live run's tab carries (spec #50): filled; without a live run, no dot at all.
    runLive: { background: colors.text },
    noRunLive: { display: "none" },
    unknown: { border: `1.5px dashed ${colors.textSubtle}` }
  }[state]
  return <span aria-hidden="true" title={t(stateLabel[state])} style={{ ...base, ...shape }} />
}

/** "+"'s list of the project's specs from its tracker; picking one opens it in a tab. */
function SpecPicker({
  read,
  onPick,
  onDismiss
}: {
  read: OverviewUpdate | undefined
  onPick: (spec: number) => void
  onDismiss: () => void
}) {
  return (
    <div
      role="dialog"
      aria-label={t("shell.tabs.picker.label")}
      onKeyDown={(e) => {
        if (e.key === "Escape") onDismiss()
      }}
      style={{
        position: "absolute",
        top: "100%",
        left: 0,
        zIndex: 10,
        marginTop: 4,
        width: 320,
        maxHeight: 360,
        overflow: "auto",
        padding: 4,
        borderRadius: radius.item,
        border: `1px solid ${colors.border}`,
        background: colors.surface
      }}
    >
      <PickerBody read={read} onPick={onPick} />
    </div>
  )
}

function PickerBody({ read, onPick }: { read: OverviewUpdate | undefined; onPick: (spec: number) => void }) {
  if (read === undefined) {
    return <p style={pickerNote}>{t("shell.tabs.picker.loading")}</p>
  }
  if (!read.ok) {
    return <p style={pickerNote}>{t("shell.tabs.picker.failed")}</p>
  }
  if (read.overview.specs.length === 0) {
    return <p style={pickerNote}>{t("shell.tabs.picker.empty")}</p>
  }
  return read.overview.specs.map((spec) => (
    <button
      key={spec.number}
      type="button"
      onClick={() => onPick(spec.number)}
      style={{
        display: "flex",
        justifyContent: "space-between",
        gap: 12,
        width: "100%",
        minHeight: target,
        padding: "0 10px",
        border: 0,
        borderRadius: radius.control,
        background: "transparent",
        color: colors.text,
        fontSize: 12.5,
        textAlign: "left"
      }}
    >
      <span>{t("shell.tab.spec", { number: spec.number, title: spec.title })}</span>
      <span style={{ color: colors.textMuted }}>{t(spec.open ? "shell.tab.state.open" : "shell.tab.state.closed")}</span>
    </button>
  ))
}

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

const iconButton = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: target,
  height: target,
  padding: 0,
  border: 0,
  borderRadius: radius.control,
  background: "transparent",
  color: "inherit"
} as const

const pickerNote = { margin: 0, padding: "8px 10px", fontSize: 12.5, color: colors.textMuted } as const
