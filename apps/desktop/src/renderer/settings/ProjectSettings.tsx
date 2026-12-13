import type { CSSProperties, ReactNode } from "react"
import type { AgentRole, ProjectSettingsView, ReadyBy, SettingsRefusal } from "../../shared/bridge"
import { SettingsRefused, useProjectSettings, useSaveProjectSettings } from "../data/projectSettings"
import { type MessageKey, t } from "../i18n/t"
import { QuestionCard } from "../onboarding/QuestionCard"
import { colors, fonts, radius, target } from "../theme/tokens"

const roles: readonly AgentRole[] = ["implementer", "reviewer", "fixer"]
const roleLabels: Record<AgentRole, MessageKey> = {
  implementer: "settings.project.agents.implementer",
  reviewer: "settings.project.agents.reviewer",
  fixer: "settings.project.agents.fixer"
}
const readyByLabels: Record<ReadyBy, MessageKey> = {
  human: "settings.project.readyBy.human"
}

const refusalLabels: Record<SettingsRefusal, MessageKey> = {
  notSetUp: "settings.project.refusal.notSetUp",
  openQuestions: "settings.project.refusal.openQuestions",
  parallelLimit: "settings.project.refusal.parallelLimit"
}

/** The reason for a notice: the engine's refusal in the locale's words, or a generic one for any other failure. */
function reason(error: Error): string {
  return t(error instanceof SettingsRefused ? refusalLabels[error.refusal] : "settings.project.refusal.failed")
}

/** The parallel limits offered; a larger one the file holds is offered too. */
const PARALLEL_CHOICES = 8

/**
 * Settings → Project (spec #35, ticket #46): the fields onboarding asked and the ones "Skip, use
 * defaults" settled, each saved to `project.yaml` as it changes, shown at once and put back with
 * the reason if the write fails.
 */
export function ProjectSettings({ project }: { project: string }) {
  return (
    <section aria-labelledby="settings-project" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <header style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <h2 id="settings-project" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
          {t("settings.project")}
        </h2>
        <p style={{ margin: 0, fontSize: 13, color: colors.textMuted }}>{t("settings.project.lead")}</p>
      </header>
      <Body project={project} />
    </section>
  )
}

function Body({ project }: { project: string }) {
  const settings = useProjectSettings(project)
  if (settings.isPending) return <p style={{ margin: 0, fontSize: 13, color: colors.textMuted }}>{t("settings.project.loading")}</p>
  if (settings.isError) {
    return (
      <p role="alert" style={{ margin: 0, fontSize: 13 }}>
        {t("settings.project.loadFailed", { reason: reason(settings.error) })}
      </p>
    )
  }
  return <Fields project={project} view={settings.data} />
}

function Fields({ project, view }: { project: string; view: ProjectSettingsView }) {
  const save = useSaveProjectSettings(project)
  const { settled } = view
  const parallel = Array.from({ length: Math.max(PARALLEL_CHOICES, settled.maxParallel) }, (_, i) => i + 1)
  return (
    <>
      {save.isError ? (
        <p role="alert" style={{ margin: 0, fontSize: 13 }}>
          {t("settings.project.saveFailed", { reason: reason(save.error) })}
        </p>
      ) : null}
      {view.questions.map((q) => (
        <QuestionCard key={q.id} question={q} onAnswer={(value) => save.mutate({ [q.id]: value })} />
      ))}
      <fieldset style={group}>
        <legend style={legend}>{t("settings.project.agents")}</legend>
        {roles.map((role) => (
          <Choice key={role} id={`settings-model-${role}`} label={t(roleLabels[role])}>
            <select
              id={`settings-model-${role}`}
              value={settled.models[role]}
              onChange={(e) => save.mutate({ models: { [role]: e.target.value } })}
              style={{ ...select, fontFamily: fonts.mono }}
            >
              {view.models.map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
            </select>
          </Choice>
        ))}
      </fieldset>
      <Choice id="settings-max-parallel" label={t("settings.project.maxParallel")}>
        <select
          id="settings-max-parallel"
          value={settled.maxParallel}
          onChange={(e) => save.mutate({ maxParallel: Number(e.target.value) })}
          style={select}
        >
          {parallel.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </Choice>
      <Choice id="settings-ready-by" label={t("settings.project.readyBy")}>
        <select
          id="settings-ready-by"
          value={settled.readyBy}
          onChange={(e) => save.mutate({ readyBy: e.target.value as ReadyBy })}
          style={select}
        >
          {view.readyBy.map((who) => (
            <option key={who} value={who}>
              {t(readyByLabels[who])}
            </option>
          ))}
        </select>
      </Choice>
    </>
  )
}

function Choice({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <label htmlFor={id} style={{ flex: 1, fontSize: 13 }}>
        {label}
      </label>
      {children}
    </div>
  )
}

const group: CSSProperties = { margin: 0, padding: 0, border: "none", minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }
const legend: CSSProperties = { padding: 0, marginBottom: 8, fontSize: 13, fontWeight: 600 }
const select: CSSProperties = {
  minHeight: target,
  minWidth: 180,
  padding: "0 8px",
  borderRadius: radius.control,
  border: `1px solid ${colors.border}`,
  background: colors.surface,
  color: colors.text,
  font: "inherit",
  fontSize: 13
}
