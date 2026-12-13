import { basename } from "node:path"
import type { LiveRun } from "@specwright/core"
import { t } from "../renderer/i18n/t"

/** How a live run reads in the tray and the quit dialog: its project's folder name, spec and lane. */
export const liveRunLabel = (run: LiveRun): string => t("runs.live.run", { project: basename(run.project), spec: run.spec, lane: run.lane })
