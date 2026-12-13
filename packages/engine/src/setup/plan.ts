/**
 * Onboarding's fixed questions (ADR 0006): each with its options, the option the repo scan
 * recommends and why, and the answer given so far. The renderer turns each reason into text.
 */
import type { ClaudeCredentialLabel } from "../app-state/credential-label.js"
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

/** The credentials this machine already has, by what may be shown of them; global to the user, not the project. */
export interface MachineAccounts {
  readonly claude?: ClaudeCredentialLabel
}

/** A question answered in `project.yaml`, or Claude for builds, answered by a credential stored for the user. */
export type QuestionId = keyof OnboardingAnswers | "claude"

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
  | { readonly kind: "subscription" }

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
 * The questions in order: Source, PR, base, Claude for builds, ADR folder, glossary. A question the
 * existing `config` already settles counts as answered; `answers` (this session's) override it.
 * Claude for builds is answered by the credential in `accounts`, never by the config, so a
 * configured repo on a fresh machine asks only for that.
 */
export function onboardingPlan(
  scan: RepoScan,
  config: OnboardingAnswers,
  answers: OnboardingAnswers,
  accounts: MachineAccounts
): Question[] {
  const github: Reason = scan.github === undefined ? { kind: "noGithubRemote" } : { kind: "githubRemote", repo: scan.github }
  const githubOption: QuestionOption = scan.github === undefined ? { value: "github", disabled: github } : { value: "github" }
  const questions: ProjectQuestion[] = [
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
  const asked: Question[] = questions.map((q) => {
    const answer = answers[q.id] ?? config[q.id]
    const allowed = q.options.some((o) => o.value === answer && o.disabled === undefined) || (answer !== undefined && isFreeForm(q.id))
    return allowed ? { ...q, answer } : q
  })
  const claude: Question = {
    id: "claude",
    // An OAuth token from `claude setup-token` builds on the user's Claude subscription; an API key is billed per use.
    options: [{ value: "oauthToken" }, { value: "apiKey" }],
    recommended: "oauthToken",
    reason: { kind: "subscription" },
    ...(accounts.claude === undefined ? {} : { answer: accounts.claude })
  }
  const afterBase = asked.findIndex((q) => q.id === "base") + 1
  return [...asked.slice(0, afterBase), claude, ...asked.slice(afterBase)]
}

/** Base and paths accept any value (Settings may set one the scan did not propose); Source and PR only their options. */
function isFreeForm(id: QuestionId): boolean {
  return id === "base" || id === "adr" || id === "glossary"
}

/** A question `project.yaml` answers, before its answer is known. */
type ProjectQuestion = Omit<Question, "answer" | "id"> & { readonly id: keyof OnboardingAnswers }

function base(scan: RepoScan): ProjectQuestion {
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

function knowledge(id: "adr" | "glossary", found: string | undefined, fallback: string, missing: Reason): ProjectQuestion {
  return found === undefined
    ? { id, options: [{ value: fallback }], recommended: fallback, reason: missing }
    : { id, options: [{ value: found }], recommended: found, reason: { kind: "found", path: found } }
}
