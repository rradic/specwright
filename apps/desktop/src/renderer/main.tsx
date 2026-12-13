import "@fontsource/inter/400.css"
import "@fontsource/inter/500.css"
import "@fontsource/inter/600.css"
import "@fontsource/geist-mono/400.css"
import "./theme/global.css"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { App } from "./App"
import { t } from "./i18n/t"

document.title = t("app.name")

/** Main opens a project window with `?project=<folder>`; without it the window shows Welcome. */
const project = new URLSearchParams(window.location.search).get("project") ?? undefined

const root = document.getElementById("root")
if (!root) throw new Error("index.html has no #root")
createRoot(root).render(
  <StrictMode>
    <App bridge={window.specwright} project={project} />
  </StrictMode>
)
