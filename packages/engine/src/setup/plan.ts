/**
 * Onboarding's fixed questions (ADR 0006): each with its options, the option the repo scan
 * recommends and why, and the answer given so far. The renderer turns each reason into text.
 */
import { DEFAULT_ADR, DEFAULT_GLOSSARY } from "../config.js"
import type { RepoScan } from "./scan.js"

/** What a person answers in onboarding; a key is absent until it is answered. */
export interface OnboardingAnswers {
  readonly source?: "local" | "github"
  readonly pr?: "github" | "none"
  readonly base?: string
  readonly adr?: string
  readonly glossary?: string
}

export type QuestionId = keyof OnboardingAnswers

/** Why an option is recommended or disabled, as data; the renderer words it. */
export type Reason =
  | { readonly kind: "githubRemote"; readonly repo: string }
  | { readonly kind: "noGithubRemote" }
  | { readonly kind: "originHead"; readonly branch: string }
  | { readonly kind: "currentBranch"; readonly branch: string }
  | { readonly kind: "noBranch" }
  | { readonly kind: "found"; readonly path: string }
  | { readonly kind: "createdLater" }
  | { readonly kind: "skeleton" }

export interface QuestionOption {
  readonly value: string
  /** Present when the option cannot be chosen, with why. */
  readonly disabled?: Reason
}

export interface Question {
  readonly id: QuestionId
  readonly options: readonly QuestionOption[]
  readonly recommended: string
  readonly reason: Reason
  /** The chosen option; absent while the question is open. */
  readonly answer?: string
}

export const DEFAULT_BASE = "main"
export { DEFAULT_ADR, DEFAULT_GLOSSARY }

/**
 * The questions in order: Source, PR, base, ADR folder, glossary. A question the existing
 * `config` already settles counts as answered; `answers` (this session's) override it.
 */
export function onboardingPlan(scan: RepoScan, config: OnboardingAnswers, answers: OnboardingAnswers): Question[] {
  const github: Reason = scan.github === undefined ? { kind: "noGithubRemote" } : { kind: "githubRemote", repo: scan.github }
  const githubOption: QuestionOption = scan.github === undefined ? { value: "github", disabled: github } : { value: "github" }
  const questions: Omit<Question, "answer">[] = [
    {
      id: "source",
      options: [{ value: "local" }, { value: "github" }],
      recommended: scan.github === undefined ? "local" : "github",
      reason: github
    },
    {
      id: "pr",
      options: [githubOption, { value: "none" }],
      recommended: scan.github === undefined ? "none" : "github",
      reason: github
    },
    base(scan),
    knowledge("adr", scan.adr, DEFAULT_ADR, { kind: "createdLater" }),
    knowledge("glossary", scan.glossary, DEFAULT_GLOSSARY, { kind: "skeleton" })
  ]
  return questions.map((q) => {
    const answer = answers[q.id] ?? config[q.id]
    const allowed = q.options.some((o) => o.value === answer && o.disabled === undefined) || (answer !== undefined && isFreeForm(q.id))
    return allowed ? { ...q, answer } : q
  })
}

/** Base and paths accept any value (Settings may set one the scan did not propose); Source and PR only their options. */
function isFreeForm(id: QuestionId): boolean {
  return id === "base" || id === "adr" || id === "glossary"
}

function base(scan: RepoScan): Omit<Question, "answer"> {
  const branches = [...new Set([scan.originHead, scan.currentBranch].filter((b) => b !== undefined))]
  const options = (branches.length > 0 ? branches : [DEFAULT_BASE]).map((value) => ({ value }))
  const reason: Reason =
    scan.originHead !== undefined
      ? { kind: "originHead", branch: scan.originHead }
      : scan.currentBranch !== undefined
        ? { kind: "currentBranch", branch: scan.currentBranch }
        : { kind: "noBranch" }
  return { id: "base", options, recommended: options[0]!.value, reason }
}

function knowledge(id: "adr" | "glossary", found: string | undefined, fallback: string, missing: Reason): Omit<Question, "answer"> {
  return found === undefined
    ? { id, options: [{ value: fallback }], recommended: fallback, reason: missing }
    : { id, options: [{ value: found }], recommended: found, reason: { kind: "found", path: found } }
}
