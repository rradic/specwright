/**
 * The lane's draft pull request on GitHub (spec #19, ticket #30), over the same REST client as the
 * tracker: the open PR from a head branch
 * (https://docs.github.com/en/rest/pulls/pulls#list-pull-requests), a draft one created
 * (https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request) and its body updated
 * (https://docs.github.com/en/rest/pulls/pulls#update-a-pull-request). Built from plain data, like the tracker.
 */
import { type Clock, systemClock } from "../clock.js"
import { Unavailable } from "../tracker.js"
import { record, rest } from "./http.js"

export interface PullRequest {
  readonly number: number
  readonly body: string
}

export interface PullRequests {
  /** The open pull request from `head`, if there is one. */
  open(head: string): Promise<PullRequest | undefined>
  /** Opens a draft pull request from `head` into `base`; returns its number. */
  create(pull: { readonly title: string; readonly head: string; readonly base: string; readonly body: string }): Promise<number>
  /** Replaces the pull request's body. */
  update(number: number, body: string): Promise<void>
}

export interface GitHubPullsOptions {
  /** `owner/name`. */
  readonly repo: string
  readonly token: string
  /** The REST API root; GitHub.com's by default. */
  readonly apiUrl?: string
  readonly onWait?: (until: string) => void
  readonly clock?: Clock
}

export function githubPulls(options: GitHubPullsOptions): PullRequests {
  const { repo, token } = options
  const api = rest(options.apiUrl ?? "https://api.github.com", token, {
    clock: options.clock ?? systemClock,
    onWait: options.onWait ?? (() => {})
  })
  const path = `/repos/${repo}`
  const owner = repo.split("/")[0] ?? ""
  return {
    async open(head) {
      const pulls = (await api.list(`${path}/pulls?state=open&head=${encodeURIComponent(`${owner}:${head}`)}`)) ?? []
      const found = pulls.map(record).find((p) => typeof p.number === "number")
      if (!found) return undefined
      return { number: found.number as number, body: typeof found.body === "string" ? found.body : "" }
    },
    async create({ title, head, base, body }) {
      const made = record(await api.send("POST", `${path}/pulls`, { title, head, base, body, draft: true }))
      if (typeof made.number !== "number") throw new Unavailable(`GitHub opened no pull request for ${head}.`)
      return made.number
    },
    async update(number, body) {
      const updated = await api.send("PATCH", `${path}/pulls/${number}`, { body })
      if (updated === undefined) throw new Unavailable(`GitHub has no pull request #${number} to update.`)
    }
  }
}
