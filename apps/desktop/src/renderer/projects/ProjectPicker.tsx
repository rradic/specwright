import { type ReactNode, useEffect, useState } from "react"
import type { ProjectSummary } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { t } from "../i18n/t"
import { colors, fonts, radius, target } from "../theme/tokens"
import { FolderIcon, SourceChip } from "./SourceChip"
import { useRecentProjects } from "./useRecentProjects"

/** The top bar's project picker: folder icon, name, path, source; its menu switches projects. */
export function ProjectPicker({ project }: { project: string }) {
  const bridge = useBridge()
  const [summary, setSummary] = useState<ProjectSummary>()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let live = true
    void bridge.projectInfo(project).then((s) => {
      if (live) setSummary(s)
    })
    return () => {
      live = false
    }
  }, [bridge, project])

  if (!summary) return null
  return (
    <div style={{ position: "relative", flex: "0 1 auto", minWidth: 0 }}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("project.picker.label", { name: summary.name, path: summary.path })}
        onClick={() => setOpen((o) => !o)}
        style={{
          minHeight: target,
          maxWidth: 420,
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "0 10px",
          border: `1px solid ${colors.border}`,
          borderRadius: radius.control,
          background: open ? colors.raised : colors.surface,
          color: colors.text,
          cursor: "pointer",
          font: "inherit"
        }}
      >
        <FolderIcon />
        <span style={{ fontSize: 13, fontWeight: 500, whiteSpace: "nowrap" }}>{summary.name}</span>
        <span
          style={{
            fontFamily: fonts.mono,
            fontSize: 11,
            color: colors.textSubtle,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap"
          }}
        >
          {summary.path}
        </span>
        <SourceChip source={summary.source} />
      </button>
      {open ? <PickerMenu onClose={() => setOpen(false)} /> : null}
    </div>
  )
}

function PickerMenu({ onClose }: { onClose: () => void }) {
  const bridge = useBridge()
  const recents = useRecentProjects()
  const choose = (action: () => Promise<unknown>) => {
    onClose()
    void action()
  }
  return (
    <div
      role="menu"
      aria-label={t("project.recent.label")}
      style={{
        position: "absolute",
        top: "calc(100% + 4px)",
        left: 0,
        zIndex: 10,
        width: 420,
        padding: 4,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.item,
        background: colors.surface,
        boxShadow: "0 8px 24px rgba(0, 0, 0, 0.4)"
      }}
    >
      {recents?.map((recent) => (
        <MenuItem key={recent.path} onClick={() => choose(() => bridge.openProject(recent.path))}>
          <FolderIcon />
          <span style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
            <span style={{ fontSize: 13 }}>{recent.name}</span>
            <span style={{ fontFamily: fonts.mono, fontSize: 11, color: colors.textSubtle, overflow: "hidden", textOverflow: "ellipsis" }}>
              {recent.path}
            </span>
          </span>
          <SourceChip source={recent.source} />
        </MenuItem>
      ))}
      <hr style={{ height: 1, margin: "4px 0", border: "none", background: colors.border }} />
      <MenuItem onClick={() => choose(() => bridge.openFolder())}>{t("project.openFolder")}</MenuItem>
    </div>
  )
}

function MenuItem({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      style={{
        width: "100%",
        minHeight: target,
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "4px 8px",
        border: "none",
        borderRadius: radius.control,
        background: "transparent",
        color: colors.text,
        textAlign: "left",
        cursor: "pointer",
        font: "inherit",
        fontSize: 13
      }}
    >
      {children}
    </button>
  )
}
