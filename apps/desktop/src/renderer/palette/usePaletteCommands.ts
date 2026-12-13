import { liveRunOf, markReadyRefusal, stateMarkedReady, type TicketState } from "@specwright/core"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { ChipChoices, SessionListItem, Tab } from "../../shared/bridge"
import { useArtifactPanel } from "../artifacts/store"
import { useBridge } from "../bridge/BridgeProvider"
import { useNewSession } from "../chat/newSession"
import { useLiveRuns } from "../data/build"
import { chipChoicesKey, useChatSessions, useChipChoices } from "../data/chat"
import { useOverview } from "../data/overview"
import { useProject } from "../data/ProjectData"
import { t } from "../i18n/t"
import { useRecentProjects } from "../projects/useRecentProjects"
import { reasonOf } from "../reasonOf"
import { orderScreens, type ScreenDefinition } from "../screens/registry"
import { changeTabs } from "../shell/changeTabs"
import { type UiState, useUiStore } from "../ui/store"
import { type Availability, available, type Command, unavailable } from "./commands"

/** How many recent sessions the palette lists. */
const RECENT_SESSIONS = 10

/**
 * The spec the active tab is about (#84): a spec's or its run's tab by its number, a session's by
 * the spec of the ticket it took over; `undefined` for anything else.
 */
export function activeSpecOf(
  tab: Tab | undefined,
  sessions: readonly SessionListItem[] | undefined,
  choices: ChipChoices | undefined
): number | undefined {
  if (tab === undefined) return undefined
  if (tab.kind === "spec" || tab.kind === "run") return Number(tab.ref)
  if (tab.kind !== "session") return undefined
  const ticket = sessions?.find((s) => s.session.id === tab.ref)?.session.takeoverTicket
  return ticket === undefined ? undefined : specOfTicket(choices, ticket)
}

const specOfTicket = (choices: ChipChoices | undefined, ticket: number) =>
  choices?.specs.find((s) => s.tickets.some((x) => x.number === ticket))?.number

/** `choices` with ticket `number`'s state changed by `to`: the optimistic write and its rollback. */
const withTicketState = (choices: ChipChoices, number: number, to: (state: TicketState) => TicketState): ChipChoices => ({
  ...choices,
  specs: choices.specs.map((s) => ({
    ...s,
    tickets: s.tickets.map((x) => (x.number === number ? { ...x, state: to(x.state) } : x))
  }))
})

const refusalText = {
  ready: "palette.ticket.markReady.ready",
  failed: "palette.ticket.markReady.ready",
  "in-progress": "palette.ticket.markReady.building",
  done: "palette.ticket.markReady.done"
} as const

export interface PaletteActions {
  /** Opens the Build dialog for `spec`. */
  readonly build: (spec: number) => void
  /** Shows a notice saying why a command failed; `undefined` clears it. */
  readonly notify: (notice: string | undefined) => void
}

/**
 * The command registry (#84): the window's commands with the context each needs and whether it
 * can run now, read from the project's specs, tickets, live runs, sessions and skills.
 */
export function usePaletteCommands(
  screens: readonly ScreenDefinition[],
  { build, notify }: PaletteActions
): { commands: Command[]; activeSpec: number | undefined } {
  const bridge = useBridge()
  const project = useProject()
  const client = useQueryClient()
  const { data: read } = useOverview(project)
  const { data: choices } = useChipChoices(project)
  const { data: live, error: liveError } = useLiveRuns(project)
  const { data: sessions } = useChatSessions(project)
  const { data: skills } = useQuery({ queryKey: ["projectCommands", project], queryFn: () => bridge.projectCommands(project) })
  const recents = useRecentProjects()
  const activeTab = useUiStore((s) => s.activeTab)
  const newSession = useNewSession()
  const activeSpec = activeSpecOf(activeTab, sessions, choices)
  const specs = read?.ok ? read.overview.specs : []

  const tabs = (apply: (ui: UiState) => void) => {
    void changeTabs(bridge, project, apply).then((e) =>
      notify(e === undefined ? undefined : t("shell.tabs.notSaved", { reason: reasonOf(e) }))
    )
  }
  const inPanel = (number: number) => {
    useArtifactPanel.getState().open({ kind: "item", number })
    useUiStore.getState().setActiveScreen("chat")
  }
  const markReady = (ticket: number) => {
    const key = chipChoicesKey(project)
    void client.cancelQueries({ queryKey: key })
    const before = client
      .getQueryData<ChipChoices>(key)
      ?.specs.flatMap((s) => s.tickets)
      .find((x) => x.number === ticket)?.state
    client.setQueryData<ChipChoices>(key, (c) => c && withTicketState(c, ticket, stateMarkedReady))
    notify(undefined)
    bridge.markReady({ project, ticket }).then(
      () => void client.invalidateQueries({ queryKey: key }),
      (e: unknown) => {
        if (before !== undefined) client.setQueryData<ChipChoices>(key, (c) => c && withTicketState(c, ticket, () => before))
        notify(t("palette.ticket.markReady.failed", { number: ticket, reason: reasonOf(e) }))
      }
    )
  }

  const commands: Command[] = []

  // Build: the active tab's spec only, greyed with why when there is none.
  const needsSpec = unavailable(t("palette.needs.spec"))
  const spec = activeSpec
  const summary = specs.find((s) => s.number === spec)
  const running = spec === undefined || live === undefined ? undefined : liveRunOf(live, spec)
  const buildCheck = (): Availability => {
    if (spec === undefined) return needsSpec
    if (summary !== undefined && !summary.open) return unavailable(t("palette.spec.closed", { spec }))
    if (running) return unavailable(t("build.start.live", { lane: running.lane }))
    if (liveError) return unavailable(t("build.start.liveFailed", { reason: reasonOf(liveError) }))
    if (live === undefined) return unavailable(t("build.start.checking"))
    return available
  }
  const withSpec = spec === undefined ? {} : { spec, keywords: `#${spec} ${summary?.title ?? ""}` }
  commands.push(
    {
      id: "build.start",
      group: "build",
      label: spec === undefined ? t("palette.build.startAny") : t("build.start.open", { spec }),
      shortcut: t("palette.shortcut.build"),
      chord: { key: "b", shift: true },
      needs: ["project", "spec"],
      ...withSpec,
      check: buildCheck,
      run: () => {
        if (spec !== undefined) build(spec)
      }
    },
    {
      id: "build.stop",
      group: "build",
      label: t("palette.build.stop"),
      needs: ["project", "spec"],
      ...withSpec,
      check: () => {
        if (spec === undefined) return needsSpec
        if (live === undefined) return unavailable(t("build.start.checking"))
        return running ? available : unavailable(t("palette.build.notLive", { spec }))
      },
      run: () => {
        if (!running) return
        notify(undefined)
        bridge.stopRun({ project, run: running.run }).catch((e: unknown) => notify(t("palette.build.stopFailed", { reason: reasonOf(e) })))
      }
    },
    {
      id: "build.open",
      group: "build",
      label: t("palette.build.open"),
      needs: ["project", "spec"],
      ...withSpec,
      check: () => (spec === undefined ? needsSpec : available),
      run: () => {
        if (spec !== undefined) tabs((ui) => ui.openBuild(spec))
      }
    }
  )

  // Specs & skills.
  commands.push({
    id: "session.new",
    group: "specs",
    label: t("palette.session.new"),
    shortcut: t("palette.shortcut.newSession"),
    needs: ["project"],
    opens: true,
    check: () => available,
    run: () => void newSession().then(notify)
  })
  for (const skill of skills ?? []) {
    commands.push({
      id: `skill.${skill.name}`,
      group: "specs",
      label: t("palette.skill", { name: skill.name }),
      detail: skill.description,
      needs: ["project"],
      opens: true,
      check: () => available,
      run: () => void newSession(`/${skill.name} `).then(notify)
    })
  }
  for (const s of specs) {
    commands.push({
      id: `spec.open.${s.number}`,
      group: "specs",
      label: t("palette.spec.open", { number: s.number, title: s.title }),
      needs: ["project"],
      spec: s.number,
      keywords: String(s.number),
      opens: true,
      check: () => available,
      run: (newTab) => (newTab ? tabs((ui) => ui.openTab({ kind: "spec", ref: String(s.number) })) : inPanel(s.number))
    })
  }

  // Tickets: open, and mark ready-for-agent, each greyed with why when it doesn't apply.
  for (const s of choices?.specs ?? []) {
    for (const ticket of s.tickets) {
      const about = { spec: s.number, keywords: `#${ticket.number} ${ticket.number} ${ticket.title} #${s.number}` }
      commands.push(
        {
          id: `ticket.open.${ticket.number}`,
          group: "tickets",
          label: t("palette.ticket.open", { number: ticket.number, title: ticket.title }),
          needs: ["project", "ticket"],
          ...about,
          opens: true,
          check: () => available,
          run: (newTab) => {
            if (newTab) tabs((ui) => ui.openTab({ kind: "spec", ref: String(s.number) }))
            inPanel(ticket.number)
          }
        },
        {
          id: `ticket.ready.${ticket.number}`,
          group: "tickets",
          label: t("palette.ticket.markReady", { number: ticket.number }),
          needs: ["project", "ticket"],
          ...about,
          check: () => {
            const refusal = markReadyRefusal(ticket.state)
            return refusal === undefined ? available : unavailable(t(refusalText[refusal], { number: ticket.number }))
          },
          run: () => markReady(ticket.number)
        }
      )
    }
  }

  // Sessions: the most recent ones.
  for (const { session } of (sessions ?? []).slice(0, RECENT_SESSIONS)) {
    const title = session.title === "" ? t("chat.untitled") : session.title
    const sessionSpec = session.takeoverTicket === undefined ? undefined : specOfTicket(choices, session.takeoverTicket)
    commands.push({
      id: `session.${session.id}`,
      group: "sessions",
      label: title,
      needs: ["project"],
      ...(sessionSpec === undefined ? {} : { spec: sessionSpec }),
      keywords: session.takeoverTicket === undefined ? "" : `#${session.takeoverTicket}`,
      opens: true,
      check: () => available,
      run: () =>
        tabs((ui) => {
          ui.openTab({ kind: "session", ref: session.id })
          useUiStore.getState().setActiveScreen("chat")
        })
    })
  }

  // Navigate: each screen, ⌘1–⌘8 by its place in the activity bar (#85), Settings, the other recent projects.
  for (const [i, screen] of orderScreens(screens).entries()) {
    const n = i + 1
    commands.push({
      id: `screen.${screen.id}`,
      group: "navigate",
      label: t("palette.navigate.screen", { screen: t(screen.label) }),
      keywords: screen.id,
      // Only ⌘1–⌘8 are bound: a ninth screen has no chord.
      ...(n <= 8 ? { shortcut: t("palette.shortcut.screen", { n }), chord: { key: String(n) } } : {}),
      needs: [],
      check: () => available,
      run: () => useUiStore.getState().setActiveScreen(screen.id)
    })
  }
  commands.push({
    id: "settings",
    group: "navigate",
    label: t("palette.navigate.settings"),
    shortcut: t("palette.shortcut.settings"),
    chord: { key: "," },
    needs: [],
    check: () => available,
    run: () => useUiStore.getState().setActiveScreen("settings")
  })
  for (const recent of recents ?? []) {
    if (recent.path === project) continue
    commands.push({
      id: `project.${recent.path}`,
      group: "navigate",
      label: t("palette.navigate.switch", { name: recent.name }),
      keywords: recent.path,
      needs: [],
      check: () => available,
      run: () => {
        bridge.openProject(recent.path).catch((e: unknown) => notify(t("palette.navigate.switchFailed", { reason: reasonOf(e) })))
      }
    })
  }
  commands.push({
    id: "project.open",
    group: "navigate",
    label: t("palette.navigate.openFolder"),
    needs: [],
    check: () => available,
    run: () => {
      bridge.openFolder().catch((e: unknown) => notify(t("palette.navigate.switchFailed", { reason: reasonOf(e) })))
    }
  })

  return { commands, activeSpec }
}
