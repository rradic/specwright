import type { ReactNode } from "react"
import type { OverviewUpdate, Prerequisite, ProjectOverview, SpecSummary } from "../../shared/bridge"
import { useOverview } from "../data/overview"
import { useProject } from "../data/ProjectData"
import { useCreateInitialCommit, useGitPrerequisites } from "../data/prerequisites"
import { useSandboxStatus } from "../data/sandbox"
import { type MessageKey, t } from "../i18n/t"
import { SourceChip } from "../projects/SourceChip"
import { runtimeName } from "../sandbox/runtime"
import { secondaryButton } from "../settings/buttons"
import { colors, fonts, radius } from "../theme/tokens"

/**
 * What is in this project (spec #35, ticket #38): the spec count at the top, then source and base,
 * then every spec with its ticket count and whether it is open. A read that failed shows its reason
 * where the list would be, never an empty list.
 */
export function Overview() {
  const project = useProject()
  const { data } = useOverview(project)

  return (
    <div style={{ padding: "24px 32px", display: "flex", flexDirection: "column", gap: 20, maxWidth: 960 }}>
      <h1 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>{t("overview.title")}</h1>
      <GitPrerequisites project={project} />
      <Sandbox project={project} />
      <Body read={data} />
    </div>
  )
}

function Body({ read }: { read: OverviewUpdate | undefined }) {
  if (read === undefined) {
    return <p style={{ margin: 0, color: colors.textSubtle, fontSize: 13 }}>{t("overview.loading")}</p>
  }
  if (read.ok) {
    return <Loaded overview={read.overview} />
  }
  return (
    <section
      role="alert"
      style={{
        padding: 16,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.item,
        display: "flex",
        flexDirection: "column",
        gap: 6
      }}
    >
      <h2 style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>{t("overview.error.title")}</h2>
      <p style={{ margin: 0, color: colors.textMuted, fontSize: 13, fontFamily: fonts.mono, whiteSpace: "pre-wrap" }}>
        {"kind" in read ? t("overview.error.engineExited", { code: read.code }) : read.reason}
      </p>
    </section>
  )
}

function Loaded({ overview }: { overview: ProjectOverview }) {
  const { specs } = overview
  const open = specs.filter((s) => s.open).length
  return (
    <>
      <p style={{ margin: 0, fontSize: 15, fontWeight: 500 }}>
        {t(specs.length === 1 ? "overview.summary.one" : "overview.summary.other", { count: specs.length, open })}
      </p>
      <dl style={{ margin: 0, display: "flex", gap: 24, fontSize: 13 }}>
        <Fact label={t("overview.source")}>
          <SourceChip source={overview.source} />
        </Fact>
        <Fact label={t("overview.base")}>
          <span style={{ fontFamily: fonts.mono }}>{overview.base}</span>
        </Fact>
      </dl>
      {specs.length === 0 ? (
        <p style={{ margin: 0, color: colors.textSubtle, fontSize: 13 }}>{t("overview.specs.empty")}</p>
      ) : (
        <SpecTable specs={specs} />
      )}
    </>
  )
}

const prerequisiteText: Record<Prerequisite, MessageKey> = {
  git: "overview.git.git",
  identity: "overview.git.identity",
  commits: "overview.git.commits"
}

/**
 * Why nothing can build while the repository lacks something from git (ticket #40): each missing
 * prerequisite in words, and for a repository with no commits the action that clears it.
 */
function GitPrerequisites({ project }: { project: string }) {
  const { data: missing, error } = useGitPrerequisites(project)
  const commit = useCreateInitialCommit(project)
  if (error) {
    return <p style={{ margin: 0, color: colors.textMuted, fontSize: 13 }}>{t("overview.git.checkFailed", { reason: error.message })}</p>
  }
  if (missing === undefined || missing.length === 0) return null
  const needsIdentity = missing.includes("commits") && missing.includes("identity")
  const canCommit = missing.includes("commits") && !needsIdentity
  return (
    <section
      aria-labelledby="overview-git"
      style={{
        padding: 16,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.item,
        display: "flex",
        flexDirection: "column",
        gap: 8
      }}
    >
      <h2 id="overview-git" style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>
        {t("overview.git.title")}
      </h2>
      {missing.map((prerequisite) => (
        <p key={prerequisite} style={{ margin: 0, color: colors.textMuted, fontSize: 13 }}>
          {t(prerequisiteText[prerequisite])}
        </p>
      ))}
      {canCommit && (
        <div>
          <button type="button" disabled={commit.isPending} onClick={() => commit.mutate()} style={secondaryButton(commit.isPending)}>
            {t("overview.git.createCommit")}
          </button>
        </div>
      )}
      {needsIdentity && <p style={{ margin: 0, color: colors.textMuted, fontSize: 13 }}>{t("overview.git.commitNeedsIdentity")}</p>}
      {commit.error ? (
        <p role="alert" style={{ margin: 0, fontSize: 13 }}>
          {t("overview.git.commitFailed", { reason: commit.error.message })}
        </p>
      ) : null}
    </section>
  )
}

/** The sandbox and its image, as checked when the Overview opened or the window last got focus. */
function Sandbox({ project }: { project: string }) {
  const { data: status, error } = useSandboxStatus(project)
  let sandbox: string
  let image: string | undefined
  if (status === undefined) {
    sandbox = error ? t("overview.sandbox.checkFailed", { reason: error.message }) : t("overview.sandbox.loading")
  } else {
    const runtime = runtimeName(status.runtime)
    if (status.state === "running") {
      sandbox = t("overview.sandbox.running", { runtime })
      image = t(`overview.image.${status.image.state}`)
    } else {
      sandbox = t(status.state === "notRunning" ? "overview.sandbox.notRunning" : "overview.sandbox.notInstalled", { runtime })
      image = t("overview.image.unknown", { runtime })
    }
  }
  return (
    <dl aria-label={t("overview.sandbox")} style={{ margin: 0, display: "flex", gap: 24, fontSize: 13 }}>
      <Fact label={t("overview.sandbox")}>{sandbox}</Fact>
      {image === undefined ? null : <Fact label={t("overview.image")}>{image}</Fact>}
    </dl>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <dt style={{ color: colors.textMuted }}>{label}</dt>
      <dd style={{ margin: 0 }}>{children}</dd>
    </div>
  )
}

const cell = { padding: "8px 10px", borderBottom: `1px solid ${colors.border}`, textAlign: "left" } as const

function SpecTable({ specs }: { specs: readonly SpecSummary[] }) {
  return (
    <table aria-label={t("overview.specs.label")} style={{ borderCollapse: "collapse", fontSize: 13, width: "100%" }}>
      <thead style={{ color: colors.textMuted, fontSize: 12 }}>
        <tr>
          <th style={{ ...cell, fontWeight: 500, width: 72 }}>{t("overview.column.number")}</th>
          <th style={{ ...cell, fontWeight: 500 }}>{t("overview.column.title")}</th>
          <th style={{ ...cell, fontWeight: 500, width: 88, textAlign: "right" }}>{t("overview.column.tickets")}</th>
          <th style={{ ...cell, fontWeight: 500, width: 88 }}>{t("overview.column.state")}</th>
        </tr>
      </thead>
      <tbody>
        {specs.map((spec) => (
          <tr key={spec.number}>
            <td style={{ ...cell, fontFamily: fonts.mono, color: colors.textMuted }}>
              {t("overview.spec.number", { number: spec.number })}
            </td>
            <td style={cell}>{spec.title}</td>
            <td style={{ ...cell, fontFamily: fonts.mono, textAlign: "right" }}>{spec.tickets}</td>
            <td style={{ ...cell, color: spec.open ? colors.text : colors.textSubtle }}>
              {t(spec.open ? "overview.spec.open" : "overview.spec.closed")}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
