import type { RecentProject } from "../../shared/bridge"
import { colors, fonts, radius, target } from "../theme/tokens"
import { FolderIcon, SourceChip } from "./SourceChip"

/** One recent project as a full-width button: name, path, source chip. */
export function RecentProjectRow({ project, onOpen }: { project: RecentProject; onOpen: (path: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(project.path)}
      style={{
        width: "100%",
        minHeight: target,
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "6px 10px",
        border: "none",
        borderRadius: radius.control,
        background: "transparent",
        color: colors.text,
        textAlign: "left",
        cursor: "pointer",
        font: "inherit"
      }}
    >
      <FolderIcon />
      <span style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
        <span style={{ fontSize: 13, fontWeight: 500 }}>{project.name}</span>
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
          {project.path}
        </span>
      </span>
      <SourceChip source={project.source} />
    </button>
  )
}
