/**
 * The GitHub tracker (spec #19, ticket #22): specs and tickets as issues of one repo, read over the
 * REST API with `fetch` (ADR 0003). A spec is an issue labelled `spec`; its tickets are its
 * sub-issues, their blockers GitHub's native blocked-by, the owner the assignee, the Touches the
 * body's. Built from plain data: it reads no keychain and no environment.
 *
 * Writes (ticket #23) go to the issue itself: a comment, the labels set, the state closed, the body
 * edited only while `updated_at` is still the one read with it. `claim` and `release` assign and
 * unassign the token's user. `create` (#62) opens an issue, adds it to its spec as a sub-issue and
 * adds its blockers, all three by the REST API; `withdraw` closes an issue as not planned.
 *
 * GitHub's rate limits are waited out (see `http.ts`), each wait reported to `onWait`.
 * `subscribe` polls the issues updated since the last poll (ticket #24).
 */
import { blockerCycles, laneDone, parseTouches, type Ticket } from "@specwright/core"
import { type Clock, systemClock } from "../clock.js"
import type { Change, Diagnostic, Item, Read, Tracker } from "../tracker.js"
import { Conflict, Invalid, NotFound, Unavailable } from "../tracker.js"
import { type Rest, record, rest } from "./http.js"

export interface GitHubTrackerOptions {
  /** `owner/name`. */
  readonly repo: string
  /** A token that can read the repo's issues; it stays in this process. */
  readonly token: string
  /** The base branch. */
  readonly base: string
  /** The REST API root; GitHub.com's by default. */
  readonly apiUrl?: string
  /** Told when a rate-limit wait starts, with the ISO instant it ends (the engine's `tracker.waiting`). */
  readonly onWait?: (until: string) => void
  /** Milliseconds between `subscribe`'s polls; 20 s by default. */
  readonly pollInterval?: number
  /** The system clock by default; a test hands in one it moves. */
  readonly clock?: Clock
}

/** The GitHub tracker; its poll controls are the `Tracker`'s own (brief §5). */
export type GitHubTracker = Tracker

const POLL_INTERVAL_MS = 20_000

const SPEC_LABEL = "spec"

/** The fields of a REST issue the tracker reads (https://docs.github.com/en/rest/issues/issues#get-an-issue). */
interface Issue {
  readonly number: number
  readonly title: string
  readonly state: "open" | "closed"
  readonly labels: readonly string[]
  readonly assignee: string | undefined
  readonly body: string
  readonly updatedAt: string
  /** `owner/name`, from `repository_url`. */
  readonly repo: string
  readonly pullRequest: boolean
}

function toIssue(raw: unknown): Issue {
  const r = record(raw)
  if (typeof r.number !== "number" || typeof r.title !== "string") throw new Unavailable("GitHub sent an issue without a number or title.")
  const login = record(r.assignee).login
  return {
    number: r.number,
    title: r.title,
    state: r.state === "closed" ? "closed" : "open",
    // A label is an object with a `name`, or a bare string.
    labels: (Array.isArray(r.labels) ? r.labels : []).flatMap((l) => {
      const name = typeof l === "string" ? l : record(l).name
      return typeof name === "string" ? [name] : []
    }),
    assignee: typeof login === "string" ? login : undefined,
    body: typeof r.body === "string" ? r.body : "",
    updatedAt: typeof r.updated_at === "string" ? r.updated_at : "",
    repo: typeof r.repository_url === "string" ? r.repository_url.split("/").slice(-2).join("/").toLowerCase() : "",
    pullRequest: r.pull_request !== undefined && r.pull_request !== null
  }
}

const isSpec = (issue: Issue) => issue.labels.includes(SPEC_LABEL)

export function githubTracker(options: GitHubTrackerOptions): GitHubTracker {
  const { repo, base } = options
  const here = repo.toLowerCase()
  const clock = options.clock ?? systemClock
  const api: Rest = rest(options.apiUrl ?? "https://api.github.com", options.token, { clock, onWait: options.onWait ?? (() => {}) })
  const path = `/repos/${repo}`
  const where = (number: number) => `${repo}#${number}`

  /** An issue of this repo, not a pull request; `undefined` when there is none. */
  async function issue(number: number): Promise<Issue | undefined> {
    const raw = await api.get(`${path}/issues/${number}`)
    if (raw === undefined) return undefined
    const found = toIssue(raw)
    return found.pullRequest ? undefined : found
  }

  async function specIssue(spec: number): Promise<Issue> {
    const found = await issue(spec)
    if (!found || !isSpec(found)) throw new NotFound(`No spec #${spec}.`)
    return found
  }

  /** The issue's parent, when it has one in this repo. */
  async function parent(number: number): Promise<Issue | undefined> {
    const raw = await api.get(`${path}/issues/${number}/parent`)
    if (raw === undefined) return undefined
    const found = toIssue(raw)
    return found.repo === here ? found : undefined
  }

  /**
   * The issue as a ticket of `spec`, with its blockers in this repo. A blocker in another repo
   * isn't a number of this repo, so it is left out of `blockedBy` with an `external-blocker`
   * diagnostic: closed, it counts as done (a warning); open, the ticket is left out of builds
   * until it closes (an error).
   */
  async function ticketOf(found: Issue, spec: number | undefined): Promise<Read<Ticket>> {
    const raw = (await api.list(`${path}/issues/${found.number}/dependencies/blocked_by`)) ?? []
    const blockers = raw.map(toIssue)
    const diagnostics: Diagnostic[] = blockers
      .filter((b) => b.repo !== here)
      .map((b) => {
        const closed = b.state === "closed"
        return {
          file: where(found.number),
          item: found.number,
          level: closed ? "warning" : "error",
          kind: "external-blocker",
          reason: closed
            ? `Blocked by ${b.repo}#${b.number} in another repo, which is closed; it counts as done.`
            : `Blocked by ${b.repo}#${b.number} in another repo, which is open; the ticket is left out of builds until it closes.`
        }
      })
    const ticket: Ticket = {
      number: found.number,
      title: found.title,
      spec,
      open: found.state === "open",
      labels: found.labels,
      blockedBy: blockers
        .filter((b) => b.repo === here)
        .map((b) => b.number)
        .sort((a, b) => a - b),
      owner: found.assignee,
      touches: isSpec(found) ? undefined : parseTouches(found.body)
    }
    return { value: ticket, diagnostics }
  }

  const asItem = (found: Issue, ticket: Ticket): Item => ({ ticket, body: found.body, hash: found.updatedAt })

  async function readTickets(spec: number): Promise<Read<readonly Ticket[]>> {
    await specIssue(spec)
    const subs = ((await api.list(`${path}/issues/${spec}/sub_issues`)) ?? [])
      .map(toIssue)
      .filter((i) => i.repo === here && !i.pullRequest)
      .sort((a, b) => a.number - b.number)
    const reads = await Promise.all(subs.map((s) => ticketOf(s, spec)))
    const tickets = reads.map((r) => r.value)
    const diagnostics = reads.flatMap((r) => r.diagnostics)
    for (const [number, cycle] of [...blockerCycles(tickets)].sort(([a], [b]) => a - b)) {
      diagnostics.push({
        file: where(number),
        item: number,
        level: "warning",
        kind: "cycle",
        reason: `In a blocked-by cycle, ${cycle.map((n) => `#${n}`).join(" → ")}; it stays Blocked until the cycle is broken.`
      })
    }
    return { value: tickets, diagnostics }
  }

  /** The spec's lane, `spec-<n>-<slug>` (ADR 0002); `Invalid` when two branches match. */
  async function lane(spec: number): Promise<string | undefined> {
    const refs = (await api.list(`${path}/git/matching-refs/heads/spec-${spec}-`)) ?? []
    const names = refs.flatMap((r) => {
      const ref = record(r).ref
      return typeof ref === "string" ? [ref.replace(/^refs\/heads\//, "")] : []
    })
    if (names.length > 1) throw new Invalid(`Spec #${spec} has more than one lane: ${names.join(", ")}.`)
    return names[0]
  }

  /** Whether the branch's tip is in the base branch: compared to it, the branch is behind or the same. */
  async function inBase(branch: string): Promise<boolean> {
    const status = record(await api.get(`${path}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}`)).status
    return status === "behind" || status === "identical"
  }

  /**
   * Another spec's ticket is in the base branch when its spec's lane is: merged, or gone (deleted
   * after its PR merged, or never made). A ticket with no spec has no lane.
   */
  async function closedOnBase(number: number): Promise<boolean> {
    const found = await issue(number)
    if (found?.state !== "closed") return false
    const spec = await parent(number)
    if (!spec) return true
    const branch = await lane(spec.number)
    return branch === undefined || inBase(branch)
  }

  /** A write's answer: `NotFound` when GitHub has no such issue. */
  const noIssue = (number: number) => new NotFound(`No spec or ticket #${number}.`)

  async function written(number: number, answer: Promise<unknown>): Promise<unknown> {
    const got = await answer
    if (got === undefined) throw noIssue(number)
    return got
  }

  /** An issue's `id`, which the sub-issue and blocked-by writes name it by (not its number). */
  async function idOf(number: number): Promise<number> {
    const id = record(await api.get(`${path}/issues/${number}`)).id
    if (typeof id !== "number") throw noIssue(number)
    return id
  }

  /** Closes an issue as not planned (https://docs.github.com/en/rest/issues/issues#update-an-issue). */
  async function withdraw(number: number): Promise<void> {
    await written(number, api.send("PATCH", `${path}/issues/${number}`, { state: "closed", state_reason: "not_planned" }))
  }

  /** The token's user's login, asked once per tracker (https://docs.github.com/en/rest/users/users#get-the-authenticated-user). */
  let me: Promise<string> | undefined
  function login(): Promise<string> {
    if (me) return me
    const asked = api.get("/user").then((raw) => {
      const name = record(raw).login
      if (typeof name !== "string") throw new Unavailable("GitHub named no user for the token.")
      return name
    })
    asked.catch(() => {
      if (me === asked) me = undefined
    })
    me = asked
    return asked
  }

  /** Whether a pull request from the lane was merged (https://docs.github.com/en/rest/pulls/pulls#list-pull-requests). */
  async function pullMerged(branch: string): Promise<boolean> {
    const owner = repo.split("/")[0] ?? ""
    const pulls = (await api.list(`${path}/pulls?state=all&head=${encodeURIComponent(`${owner}:${branch}`)}`)) ?? []
    return pulls.some((p) => typeof record(p).merged_at === "string")
  }

  // Polling (https://docs.github.com/en/rest/issues/issues#list-repository-issues): every issue
  // updated at or after `since`. `since` moves to the newest `updated_at` GitHub sent, so it is in
  // GitHub's clock, not ours; as the list includes issues updated exactly at `since`, an issue is
  // reported only when its `updated_at` differs from the one last seen. An unchanged `since` asks
  // the same URL, which GitHub answers 304 from the ETag, so a quiet poll reports nothing.
  const subscribers = new Set<(change: Change) => void>()
  let since = ""
  const seen = new Map<number, string>()
  let paused = false
  let polling: Promise<void> | undefined

  async function pollOnce(): Promise<void> {
    const query = `state=all&sort=updated&direction=asc&since=${encodeURIComponent(since)}`
    const found = ((await api.list(`${path}/issues?${query}`)) ?? []).map(toIssue).filter((i) => !i.pullRequest)
    const items: number[] = []
    for (const i of found) {
      if (seen.get(i.number) !== i.updatedAt) items.push(i.number)
      seen.set(i.number, i.updatedAt)
      if (i.updatedAt > since) since = i.updatedAt
    }
    if (items.length === 0) return
    const change: Change = { files: true, refs: false, items: [...new Set(items)].sort((a, b) => a - b) }
    for (const report of subscribers) report(change)
  }

  /** One poll at a time: a call while one is in flight joins it, so a refresh never queues behind a rate-limit wait. */
  const poll = (): Promise<void> => {
    if (!polling) {
      const next = pollOnce()
      polling = next
      const done = () => {
        if (polling === next) polling = undefined
      }
      next.then(done, done)
    }
    return polling
  }

  /** The one interval loop, running while anyone is subscribed; aborting it ends it at once. */
  let looping: AbortController | undefined
  function loop(): void {
    const stopped = new AbortController()
    looping = stopped
    since = new Date(clock.now()).toISOString().replace(/\.\d+Z$/, "Z")
    seen.clear()
    const interval = options.pollInterval ?? POLL_INTERVAL_MS
    void (async () => {
      while (true) {
        await clock.sleep(interval, stopped.signal)
        if (stopped.signal.aborted) break
        // A failed poll (GitHub unreachable, a rate limit past the cut-off) waits for the next.
        if (!paused) await poll().catch(() => {})
      }
    })()
  }

  return {
    async spec(spec) {
      const found = await specIssue(spec)
      const { value, diagnostics } = await ticketOf(found, undefined)
      return { value: asItem(found, value), diagnostics }
    },
    tickets: readTickets,
    async item(number) {
      const found = await issue(number)
      if (!found) throw new NotFound(`No spec or ticket #${number}.`)
      const spec = isSpec(found) ? undefined : await parent(number)
      if (spec && isSpec(spec)) {
        // Read through the spec, so diagnostics that need its other tickets (cycles) are found.
        const read = await readTickets(spec.number)
        const ticket = read.value.find((t) => t.number === number)
        if (ticket) return { value: asItem(found, ticket), diagnostics: read.diagnostics.filter((d) => d.item === number) }
      }
      const { value, diagnostics } = await ticketOf(found, spec && isSpec(spec) ? spec.number : undefined)
      return { value: asItem(found, value), diagnostics }
    },
    async done(spec) {
      const { value: tickets } = await readTickets(spec)
      const own = new Set(tickets.map((t) => t.number))
      const others = [...new Set(tickets.flatMap((t) => t.blockedBy))].filter((n) => !own.has(n))
      const closed = await Promise.all(others.map(async (n) => [n, await closedOnBase(n)] as const))
      return laneDone({ own: tickets, closedOnBase: new Set(closed.filter(([, c]) => c).map(([n]) => n)) })
    },
    async comment(number, text) {
      await written(number, api.send("POST", `${path}/issues/${number}/comments`, { body: text }))
    },
    async setLabels(number, labels) {
      await written(number, api.send("PUT", `${path}/issues/${number}/labels`, { labels }))
    },
    async close(number) {
      await written(number, api.send("PATCH", `${path}/issues/${number}`, { state: "closed", state_reason: "completed" }))
    },
    /**
     * `hash` is the `updated_at` read with the item. GitHub has no conditional write for issues,
     * so the check is a read just before the edit: an edit landing between the two is overwritten.
     */
    async editBody(number, body, hash) {
      const found = await issue(number)
      if (!found) throw noIssue(number)
      if (found.updatedAt !== hash) throw new Conflict(`#${number} changed since it was read.`, body, found.body)
      await written(number, api.send("PATCH", `${path}/issues/${number}`, { body }))
    },
    /** Spec issues by label (https://docs.github.com/en/rest/issues/issues#list-repository-issues), each counted by its sub-issues. */
    async specs() {
      const found = ((await api.list(`${path}/issues?labels=${SPEC_LABEL}&state=all`)) ?? [])
        .map(toIssue)
        .filter((i) => !i.pullRequest && isSpec(i))
        .sort((a, b) => a.number - b.number)
      const value = await Promise.all(
        found.map(async (s) => {
          const subs = ((await api.list(`${path}/issues/${s.number}/sub_issues`)) ?? []).map(toIssue)
          const tickets = subs.filter((i) => i.repo === here && !i.pullRequest).length
          return { number: s.number, title: s.title, open: s.state === "open", tickets }
        })
      )
      return { value, diagnostics: [] }
    },
    /**
     * Creates the issue (https://docs.github.com/en/rest/issues/issues#create-an-issue), then adds it
     * to its spec (https://docs.github.com/en/rest/issues/sub-issues#add-sub-issue) and each blocker
     * (https://docs.github.com/en/rest/issues/issue-dependencies#add-a-dependency-an-issue-is-blocked-by).
     * A later step failing closes the new issue as not planned.
     */
    async create(item) {
      if (item.parent !== undefined) await specIssue(item.parent)
      const raw = record(await api.send("POST", `${path}/issues`, { title: item.title, body: item.body, labels: [...item.labels] }))
      const { number, id } = raw
      if (typeof number !== "number" || typeof id !== "number") throw new Unavailable("GitHub sent no number for the new issue.")
      try {
        if (item.parent !== undefined)
          await written(item.parent, api.send("POST", `${path}/issues/${item.parent}/sub_issues`, { sub_issue_id: id }))
        for (const blocker of item.blockedBy ?? []) {
          const blockerId = await idOf(blocker)
          await written(number, api.send("POST", `${path}/issues/${number}/dependencies/blocked_by`, { issue_id: blockerId }))
        }
      } catch (e) {
        await withdraw(number).catch(() => undefined)
        throw e
      }
      return number
    },
    withdraw,
    me: login,
    async claim(number) {
      const user = await login()
      const got = await written(number, api.send("POST", `${path}/issues/${number}/assignees`, { assignees: [user] }))
      // GitHub leaves out a user who can't be assigned instead of failing.
      const assignees = record(got).assignees
      const listed = Array.isArray(assignees) && assignees.some((a) => record(a).login === user)
      if (!listed) throw new Invalid(`GitHub didn't assign ${user} to #${number}: they may lack access to ${repo}.`)
    },
    async release(number) {
      const user = await login()
      await written(number, api.send("DELETE", `${path}/issues/${number}/assignees`, { assignees: [user] }))
    },
    /** True when the lane's pull request was merged, or the lane's tip is in the base branch (merged by hand); no lane is `false`. */
    async landed(spec) {
      const branch = await lane(spec)
      if (branch === undefined) return false
      return (await pullMerged(branch)) || inBase(branch)
    },
    async subscribe(onChange) {
      subscribers.add(onChange)
      if (!looping) loop()
      return () => {
        subscribers.delete(onChange)
        if (subscribers.size > 0) return
        looping?.abort()
        looping = undefined
      }
    },
    // With nobody subscribed there is no one to report to, and a poll would use up the changes.
    refresh: async () => {
      if (subscribers.size > 0) await poll()
    },
    pause() {
      paused = true
    },
    resume() {
      paused = false
    },
    renumber: async () => {
      throw new Invalid("GitHub numbers its issues: two can't share a number, so nothing is renumbered.")
    }
  }
}
