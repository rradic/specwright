import type { CSSProperties } from "react"
import type { Problem } from "../../shared/bridge"
import { useArtifactPanel } from "../artifacts/store"
import { useRegenerateRolesMap } from "../data/library"
import { type MessageKey, t } from "../i18n/t"
import { overMessage } from "../library/inclusion"
import { reasonOf } from "../reasonOf"
import { secondaryButton } from "../settings/buttons"
import { colors, fonts, radius, target } from "../theme/tokens"
import { useUiStore } from "../ui/store"

type Source = Problem["source"]

/** The groups in the order the tab lists them, each under its heading. */
const GROUPS: ReadonlyArray<{ readonly source: Source; readonly heading: MessageKey }> = [
  { source: "tracker", heading: "terminal.problems.group.tracker" },
  { source: "touches", heading: "terminal.problems.group.touches" },
  { source: "placeholder", heading: "terminal.problems.group.placeholder" },
  { source: "gate", heading: "terminal.problems.group.gate" },
  { source: "inclusion", heading: "terminal.problems.group.inclusion" }
]

const gateName: Record<Extract<Problem, { source: "gate" }>["gate"], MessageKey> = {
  preflight: "terminal.problems.gate.preflight",
  merge: "terminal.problems.gate.merge",
  "lane-end": "terminal.problems.gate.laneEnd"
}

function touchesMessage({ kind, key, suggestion }: Extract<Problem, { source: "touches" }>["warning"]): string {
  switch (kind) {
    case "runs-alone":
      return key === undefined ? t("terminal.problems.touches.noTouches") : t("terminal.problems.touches.runsAlone", { key: `\`${key}\`` })
    case "ignored-key":
      return t("terminal.problems.touches.ignoredKey", { key: key ?? "" })
    case "new-key":
      return suggestion === undefined
        ? t("terminal.problems.touches.newKey", { key: key ?? "" })
        : t("terminal.problems.touches.newKeySuggest", { key: key ?? "", suggestion })
  }
}

/** What the problem says, in one line a person reads. */
function message(problem: Problem): string {
  switch (problem.source) {
    case "tracker":
      return t(`terminal.problems.tracker.${problem.kind}` as MessageKey)
    case "touches":
      return touchesMessage(problem.warning)
    case "placeholder":
      return t("terminal.problems.placeholder", { name: `{{${problem.name}}}` })
    case "gate": {
      const gate = t(gateName[problem.gate])
      return problem.ticket === undefined
        ? t("terminal.problems.gate", { lane: problem.lane, gate })
        : t("terminal.problems.gate.ticket", { lane: problem.lane, gate, ticket: problem.ticket })
    }
    case "inclusion":
      switch (problem.kind) {
        case "missing-global":
          return t("terminal.problems.inclusion.missingGlobal", { name: `~/.specwright/${problem.name}` })
        case "invalid-yaml":
          return t("terminal.problems.inclusion.invalidYaml", { file: problem.target.kind === "file" ? problem.target.path : "" })
        case "roles-drift":
          return t("terminal.problems.inclusion.rolesDrift")
        case "tokens":
          return overMessage(problem.role, problem.tokens)
      }
  }
}

/** Where a click takes the reader: the file, the item, or the gate's output. */
function targetLabel(problem: Problem): string {
  const { target } = problem
  switch (target.kind) {
    case "file":
      return target.path
    case "item":
      return t("terminal.problems.item", { number: target.number })
    case "gate":
      return t("terminal.problems.gateOutput")
    case "library":
      return t("terminal.problems.library")
  }
}

/**
 * The terminal panel's Problems tab (spec #50, ticket #67): what the engine collected, grouped by
 * where it came from. A click opens the file or the ticket in the artifact panel, or the gate's
 * output on the lane's Build screen.
 */
export function Problems({ project, problems }: { project: string; problems: readonly Problem[] }) {
  const regenerate = useRegenerateRolesMap(project)
  const openPanel = useArtifactPanel((s) => s.open)
  const openGateOutput = useUiStore((s) => s.openGateOutput)
  const setActiveScreen = useUiStore((s) => s.setActiveScreen)
  if (problems.length === 0) return <p style={note}>{t("terminal.problems.empty")}</p>
  const open = ({ target }: Problem) => {
    switch (target.kind) {
      case "file":
        return openPanel({ kind: "path", path: target.path })
      case "item":
        return openPanel({ kind: "item", number: target.number })
      case "gate":
        return openGateOutput({
          spec: target.spec,
          run: target.run,
          ...(target.ticket === undefined ? {} : { ticket: target.ticket })
        })
      case "library":
        return setActiveScreen("library")
    }
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {GROUPS.map(({ source, heading }) => {
        const mine = problems.filter((p) => p.source === source)
        if (mine.length === 0) return null
        const name = t(heading)
        return (
          <fieldset key={source} aria-label={name} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
            <legend style={headingStyle}>{t("terminal.problems.groupCount", { name, count: mine.length })}</legend>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 2 }}>
              {mine.map((problem, i) => (
                // Problems have no identity of their own; the list is read whole each time.
                // biome-ignore lint/suspicious/noArrayIndexKey: the list is replaced whole, never reordered in place
                <li key={i} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button type="button" onClick={() => open(problem)} style={row}>
                    <span style={level}>{t(problem.level === "error" ? "terminal.problems.error" : "terminal.problems.warning")}</span>
                    <span style={{ flex: 1, minWidth: 0 }}>{message(problem)}</span>
                    <span style={where}>{targetLabel(problem)}</span>
                  </button>
                  {problem.source === "inclusion" && problem.kind === "roles-drift" ? (
                    <>
                      <button
                        type="button"
                        disabled={regenerate.isPending}
                        onClick={() => regenerate.mutate()}
                        style={{ ...secondaryButton(regenerate.isPending), flex: "0 0 auto" }}
                      >
                        {t("terminal.problems.inclusion.regenerate")}
                      </button>
                      {regenerate.error ? (
                        <span role="alert" style={where}>
                          {reasonOf(regenerate.error)}
                        </span>
                      ) : null}
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          </fieldset>
        )
      })}
    </div>
  )
}

const note: CSSProperties = { margin: 0, fontSize: 12.5, color: colors.textMuted }
const headingStyle: CSSProperties = { padding: 0, margin: "0 0 4px", fontSize: 12, fontWeight: 600, color: colors.textMuted }
const row: CSSProperties = {
  width: "100%",
  minHeight: target,
  display: "flex",
  alignItems: "baseline",
  gap: 8,
  padding: "6px 8px",
  border: "none",
  borderRadius: radius.control,
  background: "transparent",
  color: colors.text,
  font: "inherit",
  fontSize: 12.5,
  textAlign: "left",
  cursor: "pointer"
}
const level: CSSProperties = { flex: "0 0 auto", width: 56, fontSize: 11.5, color: colors.textMuted }
const where: CSSProperties = { flex: "0 0 auto", fontFamily: fonts.mono, fontSize: 11.5, color: colors.textMuted }
