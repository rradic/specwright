import { useCallback, useEffect, useState } from "react"
import { isMachineQuestion, type OnboardingAnswers, type OnboardingView, type Question, type QuestionId } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { t } from "../i18n/t"
import { colors, fonts, radius, target } from "../theme/tokens"
import { ClaudeQuestion } from "./ClaudeQuestion"
import { FoundInRepo } from "./FoundInRepo"
import { GitHubQuestion } from "./GitHubQuestion"
import { GitQuestion, IdentityQuestion } from "./GitQuestions"
import { QuestionCard } from "./QuestionCard"
import { SandboxQuestion } from "./SandboxQuestion"

/** Every open question of `project.yaml` answered with its recommendation, as "Skip, use defaults" does; a machine question has no default. */
function withDefaults(questions: readonly Question[], answers: OnboardingAnswers): OnboardingAnswers {
  return Object.fromEntries([
    ...questions.filter((q) => !isMachineQuestion(q.id)).map((q) => [q.id, q.answer ?? q.recommended] as const),
    ...Object.entries(answers).filter(([, value]) => value !== undefined)
  ]) as OnboardingAnswers
}

/**
 * Onboarding for a folder without a `.specwright/project.yaml`: a fixed form (ADR 0006) with the
 * questions on the left and the live `project.yaml` and what the scan found on the right.
 *
 * `finishing` is the shortened onboarding "Setup incomplete" opens on a configured project
 * (ticket #45): only the questions open when it opened are shown, each staying once answered, and
 * finishing leaves the config as it is.
 */
export function Onboarding({
  project,
  onCreated,
  onCancel,
  finishing = false
}: {
  project: string
  onCreated: () => void
  /** Leaves the shortened onboarding for the project's screens. */
  onCancel?: () => void
  finishing?: boolean
}) {
  const bridge = useBridge()
  const [answers, setAnswers] = useState<OnboardingAnswers>({})
  const [view, setView] = useState<OnboardingView>()
  const [shown, setShown] = useState<ReadonlySet<QuestionId>>()
  const [error, setError] = useState<string>()
  const [creating, setCreating] = useState(false)
  // Bumped when a credential is saved or the sandbox may have changed, so the plan is read again with it.
  const [accounts, setAccounts] = useState(0)
  const machineChanged = useCallback(() => setAccounts((n) => n + 1), [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: `accounts` only triggers a fresh read once a credential is saved or the sandbox changed.
  useEffect(() => {
    let live = true
    bridge.onboarding({ project, answers }).then(
      (v) => {
        if (!live) return
        setView(v)
        setShown((s) => s ?? new Set(v.questions.filter((q) => q.answer === undefined).map((q) => q.id)))
      },
      (e: unknown) => {
        if (live) setError(t("onboarding.loadFailed", { reason: (e as Error).message }))
      }
    )
    return () => {
      live = false
    }
  }, [bridge, project, answers, accounts])

  if (!view) return error ? <p role="alert">{error}</p> : null

  const open = view.questions.filter((q) => q.answer === undefined).length
  // A question that opens later (the GitHub account once a source is GitHub) joins them, so none open is hidden.
  const questions = finishing ? view.questions.filter((q) => shown?.has(q.id) || q.answer === undefined) : view.questions
  // "Skip, use defaults" settles project.yaml's questions; a machine's question has no default.
  const skippable = view.questions.some((q) => q.answer === undefined && !isMachineQuestion(q.id))
  const name = view.scan.root.split(/[\\/]/).filter(Boolean).pop() ?? view.scan.root
  const reasonId = "onboarding-create-reason"
  // "Initialize git" creates the repository on the base the form holds: the answer, else the recommendation.
  const baseQuestion = view.questions.find((q) => q.id === "base")
  const base = answers.base ?? baseQuestion?.answer ?? baseQuestion?.recommended ?? ""

  const create = async () => {
    setCreating(true)
    setError(undefined)
    try {
      await bridge.applyOnboarding({ project, answers })
      onCreated()
    } catch (e) {
      setError(t(finishing ? "onboarding.finish.failed" : "onboarding.create.failed", { reason: (e as Error).message }))
    } finally {
      setCreating(false)
    }
  }

  return (
    <div
      style={{
        height: "100%",
        display: "grid",
        gridTemplateColumns: "minmax(0, 3fr) minmax(280px, 2fr)",
        background: colors.canvas,
        color: colors.text,
        fontFamily: fonts.sans
      }}
    >
      <div style={{ overflow: "auto", padding: "32px 32px 24px", display: "flex", flexDirection: "column", gap: 24 }}>
        <header style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>
            {t(finishing ? "onboarding.finish.title" : "onboarding.title", { name })}
          </h1>
          <p style={{ margin: 0, color: colors.textMuted, fontSize: 13 }}>{t(finishing ? "onboarding.finish.lead" : "onboarding.lead")}</p>
        </header>
        {questions.map((q) =>
          q.id === "claude" ? (
            <ClaudeQuestion key={q.id} project={project} question={q} onSaved={machineChanged} />
          ) : q.id === "sandbox" ? (
            <SandboxQuestion key={q.id} project={project} answers={answers} question={q} onChanged={machineChanged} />
          ) : q.id === "git" ? (
            <GitQuestion key={q.id} project={project} question={q} base={base} onChanged={machineChanged} />
          ) : q.id === "identity" ? (
            <IdentityQuestion key={q.id} project={project} question={q} onChanged={machineChanged} />
          ) : q.id === "github" ? (
            <GitHubQuestion key={q.id} question={q} onConnected={machineChanged} />
          ) : (
            <QuestionCard key={q.id} question={q} onAnswer={(value) => setAnswers((a) => ({ ...a, [q.id]: value }))} />
          )
        )}
        {error ? (
          <p role="alert" style={{ margin: 0, fontSize: 13 }}>
            {error}
          </p>
        ) : null}
        <footer style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button
            type="button"
            data-variant="primary"
            disabled={open > 0 || creating}
            aria-describedby={open > 0 ? reasonId : undefined}
            onClick={() => void create()}
            style={{
              minHeight: target,
              padding: "0 14px",
              border: "none",
              borderRadius: radius.control,
              background: open > 0 ? colors.raised : colors.accent,
              color: open > 0 ? colors.textSubtle : colors.onAccent,
              fontWeight: 600,
              cursor: open > 0 ? "not-allowed" : "pointer",
              font: "inherit"
            }}
          >
            {t(finishing ? "onboarding.finish" : "onboarding.create")}
          </button>
          {skippable ? (
            <button
              type="button"
              onClick={() => setAnswers((a) => withDefaults(view.questions, a))}
              style={{
                minHeight: target,
                padding: "0 14px",
                borderRadius: radius.control,
                border: `1px solid ${colors.border}`,
                background: "transparent",
                color: colors.text,
                cursor: "pointer",
                font: "inherit"
              }}
            >
              {t("onboarding.skip")}
            </button>
          ) : null}
          {finishing && onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              style={{
                minHeight: target,
                padding: "0 14px",
                borderRadius: radius.control,
                border: `1px solid ${colors.border}`,
                background: "transparent",
                color: colors.text,
                cursor: "pointer",
                font: "inherit"
              }}
            >
              {t("onboarding.finish.cancel")}
            </button>
          ) : null}
          {open > 0 ? (
            <span id={reasonId} style={{ color: colors.textMuted, fontSize: 13 }}>
              {t(open === 1 ? "onboarding.create.left.one" : "onboarding.create.left.other", { count: open })}
            </span>
          ) : null}
        </footer>
      </div>
      <aside
        style={{
          overflow: "auto",
          padding: "32px 24px",
          borderLeft: `1px solid ${colors.border}`,
          background: colors.surface,
          display: "flex",
          flexDirection: "column",
          gap: 24
        }}
      >
        <section aria-labelledby="onboarding-yaml" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h2 id="onboarding-yaml" style={{ margin: 0, fontSize: 12, fontWeight: 500, color: colors.textMuted, fontFamily: fonts.mono }}>
            {t("onboarding.yaml.label")}
          </h2>
          <pre style={{ margin: 0, fontFamily: fonts.mono, fontSize: 12, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>
            {view.yaml.map((line, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional; the same text may repeat.
              <div key={i}>
                {line.text}
                {line.undecided ? (
                  <span style={{ color: colors.textSubtle, fontStyle: "italic", borderBottom: `1px dashed ${colors.textSubtle}` }}>
                    {t("onboarding.yaml.undecided")}
                  </span>
                ) : null}
              </div>
            ))}
          </pre>
        </section>
        <FoundInRepo scan={view.scan} />
      </aside>
    </div>
  )
}
