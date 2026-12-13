import { useSandboxStatus } from "../data/sandbox"
import { t } from "../i18n/t"
import { ImageBuildPane } from "../sandbox/ImageBuildPane"
import { useImageBuild } from "../sandbox/useImageBuild"
import { secondaryButton } from "../settings/buttons"
import { colors } from "../theme/tokens"

const NO_ANSWERS = {}
const nothing = () => {}

/**
 * "Dockerfile changed: Rebuild image" on a set-up project's window while only an image of an
 * earlier Dockerfile (the project's, or the engine's default) exists; the image is rebuilt only on
 * click, its output in the pane below.
 */
export function ImageBanner({ project }: { project: string }) {
  const { data: status } = useSandboxStatus(project)
  const image = useImageBuild(project, NO_ANSWERS, nothing)
  const stale = status?.state === "running" && status.image.state === "stale"
  if (!stale && !image.started) return null
  // Rebuilt: the banner goes once the fresh status says so, unless the build failed and its output is worth reading.
  if (!stale && image.failed === undefined && !image.building) return null
  return (
    <div
      role="alert"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        padding: "6px 12px",
        background: colors.surface,
        borderBottom: `1px solid ${colors.border}`,
        borderLeft: `3px solid ${colors.textMuted}`,
        fontSize: 13
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <span style={{ flex: 1 }}>{t("banner.imageStale")}</span>
        {image.building ? <span style={{ fontSize: 12, color: colors.textMuted }}>{t("sandbox.building")}</span> : null}
        <button type="button" disabled={image.building} onClick={() => void image.build()} style={secondaryButton(image.building)}>
          {t("banner.imageStale.action")}
        </button>
      </div>
      {image.started ? <ImageBuildPane /> : null}
      {image.failed ? <p style={{ margin: 0, fontSize: 12 }}>{image.failed}</p> : null}
    </div>
  )
}
