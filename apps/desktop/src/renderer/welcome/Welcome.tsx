import { useBridge } from "../bridge/BridgeProvider"
import { t } from "../i18n/t"
import { RecentProjectRow } from "../projects/RecentProjectRow"
import { useRecentProjects } from "../projects/useRecentProjects"
import { colors, fonts, radius, target } from "../theme/tokens"

/** The window with no project open: recent projects and "Open folder…" (spec #35, story 2). */
export function Welcome() {
  const bridge = useBridge()
  const recents = useRecentProjects()

  return (
    <main
      style={{
        height: "100%",
        display: "flex",
        justifyContent: "center",
        overflow: "auto",
        background: colors.canvas,
        color: colors.text,
        fontFamily: fonts.sans
      }}
    >
      <div style={{ width: "min(560px, 100%)", padding: "72px 24px", display: "flex", flexDirection: "column", gap: 24 }}>
        <header style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600 }}>{t("welcome.title")}</h1>
          <p style={{ margin: 0, color: colors.textMuted, fontSize: 13 }}>{t("welcome.lead")}</p>
        </header>
        <div>
          <button
            type="button"
            onClick={() => void bridge.openFolder()}
            style={{
              minHeight: target,
              padding: "0 14px",
              border: "none",
              borderRadius: radius.control,
              background: colors.accent,
              color: colors.onAccent,
              fontWeight: 600,
              cursor: "pointer",
              font: "inherit"
            }}
          >
            {t("project.openFolder")}
          </button>
        </div>
        <section aria-labelledby="welcome-recent" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h2 id="welcome-recent" style={{ margin: 0, fontSize: 12, fontWeight: 500, color: colors.textMuted }}>
            {t("project.recent.label")}
          </h2>
          {recents?.length === 0 ? (
            <p style={{ margin: 0, color: colors.textSubtle, fontSize: 13 }}>{t("welcome.recent.empty")}</p>
          ) : (
            <ul aria-labelledby="welcome-recent" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {recents?.map((project) => (
                <li key={project.path}>
                  <RecentProjectRow project={project} onOpen={(path) => void bridge.openProject(path)} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  )
}
