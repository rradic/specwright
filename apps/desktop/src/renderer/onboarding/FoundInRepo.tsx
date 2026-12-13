import type { RepoScan } from "../../shared/bridge"
import { t } from "../i18n/t"
import { colors } from "../theme/tokens"

/** What the scan saw, one line each, so the developer sees what Specwright already understood. */
export function foundLines(scan: RepoScan): string[] {
  const lines: string[] = []
  lines.push(t(!scan.git ? "onboarding.found.notGit" : scan.hasCommits ? "onboarding.found.git" : "onboarding.found.noCommits"))
  const remote = scan.remotes.find((r) => r.name === "origin") ?? scan.remotes[0]
  if (scan.github !== undefined) lines.push(t("onboarding.found.githubRemote", { repo: scan.github }))
  else if (remote !== undefined) lines.push(t("onboarding.found.remote", { name: remote.name, url: remote.url }))
  if (scan.originHead !== undefined) lines.push(t("onboarding.found.originHead", { branch: scan.originHead }))
  else if (scan.currentBranch !== undefined) {
    const key = scan.remotes.length === 0 ? "onboarding.found.branchNoRemote" : "onboarding.found.branch"
    lines.push(t(key, { branch: scan.currentBranch }))
  }
  if (scan.git) {
    const { name, email } = scan.identity
    lines.push(
      name !== undefined && email !== undefined ? t("onboarding.found.identity", { name, email }) : t("onboarding.found.noIdentity")
    )
  }
  if (scan.stack.length > 0) lines.push(t("onboarding.found.stack", { stack: scan.stack.join(", ") }))
  if (scan.claudeMd) lines.push(t("onboarding.found.claudeMd"))
  if (scan.skills.length > 0) {
    const key = scan.skills.length === 1 ? "onboarding.found.skills.one" : "onboarding.found.skills.other"
    lines.push(t(key, { count: scan.skills.length, names: scan.skills.join(", ") }))
  }
  if (scan.adr !== undefined) lines.push(t("onboarding.found.adr", { path: scan.adr }))
  if (scan.glossary !== undefined) lines.push(t("onboarding.found.glossary", { path: scan.glossary }))
  if (scan.config) lines.push(t("onboarding.found.config"))
  lines.push(t(scan.gh ? "onboarding.found.gh" : "onboarding.found.noGh"))
  lines.push(t(scan.claude ? "onboarding.found.claude" : "onboarding.found.noClaude"))
  return lines
}

export function FoundInRepo({ scan }: { scan: RepoScan }) {
  return (
    <section aria-labelledby="onboarding-found" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h2 id="onboarding-found" style={{ margin: 0, fontSize: 12, fontWeight: 500, color: colors.textMuted }}>
        {t("onboarding.found.label")}
      </h2>
      <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
        {foundLines(scan).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  )
}
