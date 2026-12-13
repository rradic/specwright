import { liveRunOf } from "@specwright/core"
import { type CSSProperties, type ReactNode, useId, useState } from "react"
import type { CredentialSummary, ProjectSettingsView, SandboxStatus } from "../../shared/bridge"
import { useBuildPlan, useLiveRuns, useStartRun } from "../data/build"
import { useCredentials } from "../data/credentials"
import { useOverview } from "../data/overview"
import { useProject } from "../data/ProjectData"
import { useProjectSettings } from "../data/projectSettings"
import { useSandboxStatus } from "../data/sandbox"
import { t } from "../i18n/t"
import { sandboxText } from "../sandbox/runtime"
import { SandboxAction } from "../sandbox/SandboxAction"
import { colors, radius, target } from "../theme/tokens"
import { useUiStore } from "../ui/store"
import { primary, secondary, secondaryOf } from "./buttons"
import { emptyPlanText, PlanBody } from "./Plan"

/**
 * "Build spec N…" (spec #50, ticket #54), on the Build screen's empty state and its run tab: opens
 * the dialog that starts a run, and is disabled with the reason while a run is live on the lane (ADR 0002).
 */
export function BuildSpec({ spec, filled = false }: { spec: number; filled?: boolean }) {
  const project = useProject()
  const { data: live, error: liveError } = useLiveRuns(project)
  const [open, setOpen] = useState(false)
  const reasonId = useId()
  const running = live === undefined ? undefined : liveRunOf(live, spec)
  const disabled = live === undefined || running !== undefined
  const reason = running
    ? t("build.start.live", { lane: running.lane })
    : liveError
      ? t("build.start.liveFailed", { reason: reasonOf(liveError) })
      : live === undefined
        ? t("build.start.checking")
        : undefined
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-start" }}>
      <button
        type="button"
        disabled={disabled}
        aria-describedby={reason ? reasonId : undefined}
        onClick={() => setOpen(true)}
        style={filled ? primary(disabled) : secondaryOf(disabled)}
      >
        {t("build.start.open", { spec })}
      </button>
      {reason ? (
        <p id={reasonId} style={note}>
          {reason}
        </p>
      ) : null}
      {open && !running ? <BuildDialog spec={spec} onClose={() => setOpen(false)} /> : null}
    </div>
  )
}

/** One readiness check: what it found, and the fix when it failed. */
interface Check {
  readonly key: string
  readonly ok: boolean
  /** A sentence about what the check found; when it failed, the reason the run can't start. */
  readonly text: string
  readonly fix?: ReactNode
}

/**
 * The dialog: a title, the readiness checks, the round plan, "Notify me", Cancel and the primary
 * "Build in background". It names no command and no parallel, agent or model option (ADR 0003;
 * those are in Settings). Starting opens the lane's Build tab; main adds the credentials.
 */
function BuildDialog({ spec, onClose }: { spec: number; onClose: () => void }) {
  const project = useProject()
  const titleId = useId()
  const reasonId = useId()
  const emptyId = useId()
  const plan = useBuildPlan(project, spec)
  const overview = useOverview(project)
  const sandbox = useSandboxStatus(project)
  const credentials = useCredentials()
  const settings = useProjectSettings(project)
  const start = useStartRun(project, spec)
  const openTab = useUiStore((s) => s.openTab)
  const setActiveScreen = useUiStore((s) => s.setActiveScreen)
  const [notify, setNotify] = useState(true)

  const title = overview.data?.ok ? overview.data.overview.specs.find((s) => s.number === spec)?.title : undefined
  const connect = () => {
    setActiveScreen("settings")
    onClose()
  }
  const checks = readiness({
    sandbox: sandbox.data,
    sandboxError: sandbox.error,
    credentials: credentials.data,
    settings: settings.error ? { error: settings.error } : settings.data,
    connect: (
      <button type="button" onClick={connect} style={secondary}>
        {t("build.ready.connect")}
      </button>
    ),
    sandboxFix: (status) => (
      <SandboxAction project={project} answers={NO_ANSWERS} status={status} onChanged={() => void sandbox.refetch()} />
    )
  })
  const checking = checks === undefined || plan.data === undefined
  const failed = checks?.find((c) => !c.ok)
  const empty = plan.data === undefined ? undefined : emptyPlanText(plan.data)
  const blocked: { id: string; text?: string } | undefined = checking
    ? { id: reasonId, text: plan.error ? t("build.plan.notRead", { reason: reasonOf(plan.error) }) : t("build.ready.checking") }
    : failed
      ? { id: reasonId, text: failed.text }
      : empty
        ? { id: emptyId }
        : undefined
  const refused = start.data && !start.data.ok ? start.data.reason : start.error ? reasonOf(start.error) : undefined
  const disabled = blocked !== undefined || start.isPending

  const go = () =>
    start.mutate(
      { notify },
      {
        onSuccess: (started) => {
          if (!started.ok) return
          openTab({ kind: "run", ref: String(spec) })
          setActiveScreen("build")
          onClose()
        }
      }
    )

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose()
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 20,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(0, 0, 0, 0.5)"
      }}
    >
      <div
        style={{
          width: 560,
          maxHeight: "85vh",
          overflow: "auto",
          padding: 20,
          borderRadius: radius.item,
          border: `1px solid ${colors.border}`,
          background: colors.surface
        }}
      >
        <h1 id={titleId} style={{ margin: "0 0 12px", fontSize: 16 }}>
          {title === undefined ? t("build.dialog.titleUntitled", { spec }) : t("build.dialog.title", { spec, title })}
        </h1>
        <ul
          aria-label={t("build.ready.label")}
          style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}
        >
          {checks === undefined ? (
            <li style={note}>{t("build.ready.checking")}</li>
          ) : (
            checks.map((check) => (
              <li key={check.key} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13 }}>
                <span aria-hidden="true" style={{ width: 12, color: check.ok ? colors.text : colors.textMuted }}>
                  {check.ok ? "✓" : "✕"}
                </span>
                {check.ok || check.fix === undefined ? (
                  <span>{check.text}</span>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: 1 }}>{check.fix}</div>
                )}
              </li>
            ))
          )}
        </ul>
        {plan.data ? <PlanBody plan={plan.data} emptyId={emptyId} /> : null}
        <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: target, marginTop: 16, fontSize: 13 }}>
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          {t("build.dialog.notify")}
        </label>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
          <button type="button" onClick={onClose} style={secondary}>
            {t("build.cancel")}
          </button>
          <button type="button" disabled={disabled} aria-describedby={blocked?.id} onClick={go} style={primary(disabled)}>
            {t("build.dialog.start")}
          </button>
        </div>
        {blocked?.text ? (
          <p id={blocked.id} style={{ ...note, marginTop: 8, textAlign: "right" }}>
            {blocked.text}
          </p>
        ) : null}
        {refused ? <p style={{ ...note, marginTop: 8, textAlign: "right" }}>{t("build.dialog.refused", { reason: refused })}</p> : null}
      </div>
    </div>
  )
}

const NO_ANSWERS = {}

/** Whether the run needs a GitHub account: the lane opens its PR on GitHub (the engine's `start` refuses without one then). */
const needsGithub = (view: ProjectSettingsView | undefined): boolean => view?.questions.find((q) => q.id === "pr")?.answer === "github"

/**
 * The readiness checks, in order: the sandbox running with the current Dockerfile's image, the
 * Claude credential, and the GitHub account when the lane needs one. `undefined` while one is unread.
 */
function readiness({
  sandbox,
  sandboxError,
  credentials,
  settings,
  connect,
  sandboxFix
}: {
  sandbox: SandboxStatus | undefined
  sandboxError: Error | null
  credentials: readonly CredentialSummary[] | undefined
  settings: ProjectSettingsView | { error: Error } | undefined
  connect: ReactNode
  sandboxFix: (status: SandboxStatus) => ReactNode
}): readonly Check[] | undefined {
  const sandboxCheck: Check | undefined = sandboxError
    ? { key: "sandbox", ok: false, text: t("sandbox.checkFailed", { reason: sandboxError.message }) }
    : sandbox === undefined
      ? undefined
      : {
          key: "sandbox",
          ok: sandbox.state === "running" && sandbox.image.state === "built",
          text: sandboxText(sandbox),
          fix: sandboxFix(sandbox)
        }
  if (sandboxCheck === undefined || credentials === undefined || settings === undefined) return undefined
  const claude = credentials.find((c) => c.kind === "claude")
  const github = credentials.find((c) => c.kind === "github")
  const checks: Check[] = [
    sandboxCheck,
    claude
      ? { key: "claude", ok: true, text: t("build.ready.claude") }
      : { key: "claude", ok: false, text: t("build.ready.claude.missing"), fix: withFix(t("build.ready.claude.missing"), connect) }
  ]
  if ("error" in settings) {
    checks.push({ key: "settings", ok: false, text: t("build.ready.settings.failed", { reason: settings.error.message }) })
  } else if (needsGithub(settings)) {
    const missing =
      github === undefined ? t("build.ready.github.missing") : github.reconnect ? t("build.ready.github.reconnect") : undefined
    checks.push(
      missing === undefined
        ? { key: "github", ok: true, text: t("build.ready.github", { login: github?.label ?? "" }) }
        : { key: "github", ok: false, text: missing, fix: withFix(missing, connect) }
    )
  }
  return checks
}

const withFix = (text: string, fix: ReactNode) => (
  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
    <span style={{ flex: 1 }}>{text}</span>
    {fix}
  </div>
)

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

const note: CSSProperties = { margin: 0, fontSize: 12, color: colors.textMuted }
