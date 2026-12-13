/**
 * Onboarding's fixed questions (ADR 0006): each with its options, the option the repo scan
 * recommends and why, and the answer given so far. The renderer turns each reason into text.
 */
import type { ClaudeCredentialLabel } from "../app-state/credential-label.js"
import { type AgentRole, DEFAULT_ADR, DEFAULT_GLOSSARY } from "../config.js"
import type { SandboxStatus } from "./sandbox.js"
import { missingPrerequisites, type RepoScan } from "./scan.js"

/** What a person answers with onboarding's questions; a key is absent until it is answered. */
export interface QuestionAnswers {
  readonly source?: "local" | "github"
  readonly pr?: "github" | "none"
  readonly base?: string
  readonly adr?: string
  readonly glossary?: string
}

/** Who gives tickets `ready-for-agent` (`triage.ready_by`). */
/** Only `human` is specified (brief §8); a second value waits for triage by an agent. */
export type ReadyBy = "human"
export const READY_BY: readonly ReadyBy[] = ["human"]

/**
 * What "Skip, use defaults" settles without asking (agents per role, parallel limit, `ready_by`)
 * and Settings → Project changes later; a key is absent while it keeps its value or default.
 */
export interface SettledAnswers {
  readonly maxParallel?: number
  readonly readyBy?: ReadyBy
  /** The model each role's agent runs; the agent itself stays as written. */
  readonly models?: Partial<Record<AgentRole, string>>
}

/** Everything onboarding and Settings → Project write to `project.yaml`. */
export interface OnboardingAnswers extends QuestionAnswers, SettledAnswers {}

/** The models Settings → Project offers each role; a value the file holds is offered too. */
export const MODELS: readonly string[] = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]

/**
 * What this machine already has: the credentials, by what may be shown of them, global to the user
 * rather than the project; and the sandbox's status, when it was checked.
 */
export interface MachineAccounts {
  readonly claude?: ClaudeCredentialLabel
  /** The connected GitHub account's login; absent when none is, or its token needs reconnecting. */
  readonly github?: string
  /** The configured sandbox's state; the sandbox question is asked only when it is known. */
  readonly sandbox?: SandboxStatus
}

/**
 * A question answered in `project.yaml`; an account (GitHub, Claude for builds), answered by a
 * credential stored for the user; or the sandbox, answered by its image being built on this machine.
 */
export type QuestionId = keyof QuestionAnswers | "github" | "claude" | "sandbox" | GitQuestionId

/**
 * A git prerequisite the folder lacks, answered by meeting it (ticket #40): `git` by initializing
 * a repository, `identity` by setting `user.name` and `user.email` for it. The first commit is no
 * question: it waits until onboarding's files exist, and the Overview offers it.
 */
export type GitQuestionId = "git" | "identity"

/** The questions this machine answers (the user's accounts, the sandbox) rather than `project.yaml`. */
export const ACCOUNT_QUESTIONS: readonly QuestionId[] = ["github", "claude", "sandbox"]

/** The questions the repository answers by meeting a git prerequisite, not with a value in `project.yaml`. */
export const GIT_QUESTIONS: readonly QuestionId[] = ["git", "identity"]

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
  | { readonly kind: "deviceFlow" }
  | { readonly kind: "ghInstalled" }
  | { readonly kind: "sandbox"; readonly status: SandboxStatus }
  | { readonly kind: "noGit" }
  /** `user.name` or `user.email` is unset; what is set prefills the fields. */
  | { readonly kind: "identity"; readonly name?: string; readonly email?: string }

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
 * The questions in order: the git prerequisites the scan found missing (a repository, then an
 * identity), Source, PR, base, GitHub account (when the source or PR is GitHub),
 * Claude for builds, the sandbox (when its status is known), ADR folder, glossary. A question the existing `config` already settles counts
 * as answered; `answers` (this session's) override it. The accounts are answered by the
 * credentials in `accounts`, never by the config, so a configured repo on a fresh machine asks
 * only for those.
 */
export function onboardingPlan(scan: RepoScan, config: QuestionAnswers, answers: QuestionAnswers, accounts: MachineAccounts): Question[] {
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
    if (q.options.some((o) => o.value === answer && o.disabled === undefined)) return { ...q, answer }
    // A free-form value the scan did not propose (set in the file or in Settings) is offered as it stands.
    if (answer !== undefined && isFreeForm(q.id)) return { ...q, options: [...q.options, { value: answer }], answer }
    return q
  })
  const claude: Question = {
    id: "claude",
    // An OAuth token from `claude setup-token` builds on the user's Claude subscription; an API key is billed per use.
    options: [{ value: "oauthToken" }, { value: "apiKey" }],
    recommended: "oauthToken",
    reason: { kind: "subscription" },
    ...(accounts.claude === undefined ? {} : { answer: accounts.claude })
  }
  const onGitHub = asked.some((q) => (q.id === "source" || q.id === "pr") && q.answer === "github")
  const afterBase = asked.findIndex((q) => q.id === "base") + 1
  const machine = accounts.sandbox === undefined ? [claude] : [claude, sandboxQuestion(accounts.sandbox)]
  return [
    ...gitQuestions(scan),
    ...asked.slice(0, afterBase),
    ...(onGitHub ? [githubAccount(scan, accounts)] : []),
    ...machine,
    ...asked.slice(afterBase)
  ]
}

/** One open question per git prerequisite onboarding meets; each leaves the plan once the scan no longer finds it missing. */
function gitQuestions(scan: RepoScan): Question[] {
  return missingPrerequisites(scan).flatMap((missing): Question[] => {
    if (missing === "git") return [{ id: "git", options: [{ value: "init" }], recommended: "init", reason: { kind: "noGit" } }]
    if (missing === "identity") {
      const { name, email } = scan.identity
      const reason: Reason = { kind: "identity", ...(name === undefined ? {} : { name }), ...(email === undefined ? {} : { email }) }
      return [{ id: "identity", options: [{ value: "repo" }], recommended: "repo", reason }]
    }
    return []
  })
}

/** The configured runtime, answered once it runs and holds the image for the current Dockerfile; its status says what to do next. */
function sandboxQuestion(status: SandboxStatus): Question {
  const ready = status.state === "running" && status.image.state === "built"
  return {
    id: "sandbox",
    options: [{ value: status.runtime }],
    recommended: status.runtime,
    reason: { kind: "sandbox", status },
    ...(ready ? { answer: status.runtime } : {})
  }
}

/** The GitHub account: the device flow always, and importing `gh`'s login when `gh` is installed, which is then recommended. */
function githubAccount(scan: RepoScan, accounts: MachineAccounts): Question {
  return {
    id: "github",
    options: scan.gh ? [{ value: "deviceFlow" }, { value: "gh" }] : [{ value: "deviceFlow" }],
    recommended: scan.gh ? "gh" : "deviceFlow",
    reason: scan.gh ? { kind: "ghInstalled" } : { kind: "deviceFlow" },
    ...(accounts.github === undefined ? {} : { answer: accounts.github })
  }
}

/** Base and paths accept any value (Settings may set one the scan did not propose); Source and PR only their options. */
function isFreeForm(id: QuestionId): boolean {
  return id === "base" || id === "adr" || id === "glossary"
}

/** A question `project.yaml` answers, before its answer is known. */
type ProjectQuestion = Omit<Question, "answer" | "id"> & { readonly id: keyof QuestionAnswers }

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
