/**
 * A fake GitHub REST server for the GitHub tracker's tests (spec #19): a real HTTP server on
 * localhost that speaks the endpoints the tracker reads, with ETags and `304 Not Modified`. Its
 * state is plain data the test seeds and changes; it records every request it answers.
 *
 * Endpoints and shapes follow GitHub's REST docs: issues
 * (https://docs.github.com/en/rest/issues/issues#get-an-issue), sub-issues and the parent
 * (https://docs.github.com/en/rest/issues/sub-issues), blocked-by
 * (https://docs.github.com/en/rest/issues/issue-dependencies), matching refs
 * (https://docs.github.com/en/rest/git/refs#list-matching-references), compare
 * (https://docs.github.com/en/rest/commits/commits#compare-two-commits), the repo's issue list with
 * `since` (https://docs.github.com/en/rest/issues/issues#list-repository-issues), and the writes: comments
 * (https://docs.github.com/en/rest/issues/comments#create-an-issue-comment), creating an issue
 * (https://docs.github.com/en/rest/issues/issues#create-an-issue), adding a sub-issue by its `id`
 * (https://docs.github.com/en/rest/issues/sub-issues#add-sub-issue), adding a blocker by its `id`
 * (https://docs.github.com/en/rest/issues/issue-dependencies#add-a-dependency-an-issue-is-blocked-by), labels
 * (https://docs.github.com/en/rest/issues/labels#set-labels-for-an-issue), updating an issue
 * (https://docs.github.com/en/rest/issues/issues#update-an-issue), assignees
 * (https://docs.github.com/en/rest/issues/assignees), the token's user
 * (https://docs.github.com/en/rest/users/users#get-the-authenticated-user) and pull requests by
 * head (https://docs.github.com/en/rest/pulls/pulls#list-pull-requests), creating one
 * (https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request) and updating its body
 * (https://docs.github.com/en/rest/pulls/pulls#update-a-pull-request); conditional requests
 * (https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate)
 * and rate-limit answers
 * (https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#exceeding-the-rate-limit).
 */
import { createHash } from "node:crypto"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import type { SeedItem, SeedLane } from "../tracker.contract.js"

export interface FakeIssue {
  /** `owner/name`. */
  readonly repo: string
  readonly number: number
  title: string
  state: "open" | "closed"
  /** Why a closed issue was closed: `completed` or `not_planned`. */
  stateReason?: string
  labels: string[]
  /** Every assignee; the first is the issue's `assignee`. */
  assignees: string[]
  body: string | null
  updatedAt: string
  /** The parent issue's number, in the same repo. */
  parent: number | undefined
  blockedBy: { readonly repo: string; readonly number: number }[]
  pullRequest?: boolean
  /** The comments' bodies, oldest first. */
  comments: string[]
}

export interface FakePull {
  /** The head branch, in the repo itself. */
  readonly head: string
  merged: boolean
  /** Set by a create; a pull a test pushes gets the next free number when listed. */
  number?: number
  title?: string
  base?: string
  body?: string | null
  draft?: boolean
}

export interface FakeBranch {
  /** The branch tip is in the base branch: compare reports `behind`, else `ahead`. */
  inBase: boolean
}

export interface FakeRequest {
  readonly method: string
  /** The path and query, as sent. */
  readonly path: string
  readonly ifNoneMatch: string | undefined
  readonly authorization: string | undefined
  readonly status: number
}

/** One canned answer: a status, its headers and a JSON body. */
export interface FakeAnswer {
  readonly status: number
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: unknown
}

export interface FakeGitHub {
  /** The API root to hand the tracker as `apiUrl`. */
  readonly url: string
  readonly repo: string
  /** Every issue, keyed `owner/name#number`. */
  readonly issues: Map<string, FakeIssue>
  readonly branches: Map<string, FakeBranch>
  readonly pulls: FakePull[]
  /** The login `GET /user` names: the token's user. */
  login: string
  readonly requests: FakeRequest[]
  /** While set, every request is answered with this status and no body. */
  failWith: number | undefined
  /** While set, a request it gives a status for is answered with that status and no body. */
  failWhen: ((method: string, path: string) => number | undefined) | undefined
  /** Answers given, in order, to the next requests instead of the real ones (a rate limit, say). */
  readonly queued: FakeAnswer[]
  issue(number: number, repo?: string): FakeIssue
  add(issue: Partial<FakeIssue> & Pick<FakeIssue, "number" | "title">): FakeIssue
  /** Replaces every issue and branch with the contract suite's seed. */
  seed(items: readonly SeedItem[], lanes?: readonly SeedLane[]): void
  close(): Promise<void>
}

const PER_PAGE_DEFAULT = 30
const PER_PAGE_MAX = 100

export async function fakeGitHub(repo = "acme/widgets"): Promise<FakeGitHub> {
  const issues = new Map<string, FakeIssue>()
  const branches = new Map<string, FakeBranch>()
  const pulls: FakePull[] = []
  const requests: FakeRequest[] = []
  let clock = Date.parse("2026-12-01T10:00:00Z")
  const key = (r: string, n: number) => `${r}#${n}`
  const stamp = () => {
    clock += 60_000
    return new Date(clock).toISOString().replace(/\.\d+Z$/, "Z")
  }

  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on("data", (c: Buffer) => chunks.push(c))
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8")
      const status = answer(req, res, text === "" ? undefined : record(JSON.parse(text)))
      requests.push({
        method: req.method ?? "GET",
        path: req.url ?? "",
        ifNoneMatch: req.headers["if-none-match"],
        authorization: req.headers.authorization,
        status
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  /** An issue's `id`, which GitHub keeps apart from its number: the sub-issue and blocked-by writes name issues by it. */
  const idOf = (i: Pick<FakeIssue, "repo" | "number">) => (i.repo === repo ? 1_000_000 : 2_000_000) + i.number
  const json = (i: FakeIssue) => ({
    id: idOf(i),
    url: `${url}/repos/${i.repo}/issues/${i.number}`,
    repository_url: `${url}/repos/${i.repo}`,
    number: i.number,
    title: i.title,
    state: i.state,
    state_reason: i.state === "closed" ? (i.stateReason ?? "completed") : null,
    labels: i.labels.map((name) => ({ name })),
    assignee: i.assignees[0] === undefined ? null : { login: i.assignees[0] },
    assignees: i.assignees.map((login) => ({ login })),
    body: i.body,
    updated_at: i.updatedAt,
    ...(i.pullRequest ? { pull_request: { url: `${url}/repos/${i.repo}/pulls/${i.number}` } } : {})
  })

  function answer(req: IncomingMessage, res: ServerResponse, body: Record<string, unknown> | undefined): number {
    if (fake.failWith !== undefined) return send(res, fake.failWith, undefined)
    const failed = fake.failWhen?.(req.method ?? "GET", req.url ?? "")
    if (failed !== undefined) return send(res, failed, undefined)
    const canned = fake.queued.shift()
    if (canned) {
      for (const [name, value] of Object.entries(canned.headers ?? {})) res.setHeader(name, value)
      return send(res, canned.status, canned.body === undefined ? undefined : JSON.stringify(canned.body))
    }
    const at = new URL(req.url ?? "/", url)
    const respond = (out: unknown) => sendJson(req, res, out)
    if (req.method === "GET" && at.pathname === "/user") return respond({ login: fake.login })
    const prefix = `/repos/${repo}/`
    if (!at.pathname.startsWith(prefix)) return notFound(res)
    const rest = decodeURIComponent(at.pathname.slice(prefix.length))
    if (req.method !== "GET") return write(req.method ?? "", rest, body ?? {}, res)
    const page = (all: unknown[]) => paged(req, res, at, all)

    if (rest === "issues" && at.searchParams.has("labels")) {
      // Every issue carrying all the comma-separated labels; `state=all` takes open and closed.
      const wanted = (at.searchParams.get("labels") ?? "").split(",")
      const all = at.searchParams.get("state") === "all"
      return page(
        [...issues.values()]
          .filter((i) => i.repo === repo && (all || i.state === "open") && wanted.every((l) => i.labels.includes(l)))
          .sort((a, b) => b.number - a.number)
          .map(json)
      )
    }
    if (rest === "issues") {
      // Open and closed issues and pull requests updated at or after `since`, oldest change first.
      const since = at.searchParams.get("since") ?? ""
      if (
        at.searchParams.get("state") !== "all" ||
        at.searchParams.get("sort") !== "updated" ||
        at.searchParams.get("direction") !== "asc"
      ) {
        return send(res, 422, JSON.stringify({ message: "The fake answers only state=all&sort=updated&direction=asc." }))
      }
      return page(
        [...issues.values()]
          .filter((i) => i.repo === repo && i.updatedAt >= since)
          .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.number - b.number)
          .map(json)
      )
    }
    let m = /^issues\/(\d+)$/.exec(rest)
    if (m) {
      const found = issues.get(key(repo, Number(m[1])))
      return found ? respond(json(found)) : notFound(res)
    }
    m = /^issues\/(\d+)\/sub_issues$/.exec(rest)
    if (m) {
      const parent = Number(m[1])
      if (!issues.has(key(repo, parent))) return notFound(res)
      return page(
        [...issues.values()]
          .filter((i) => i.repo === repo && i.parent === parent)
          .sort((a, b) => a.number - b.number)
          .map(json)
      )
    }
    m = /^issues\/(\d+)\/parent$/.exec(rest)
    if (m) {
      const child = issues.get(key(repo, Number(m[1])))
      const parent = child?.parent === undefined ? undefined : issues.get(key(repo, child.parent))
      return parent ? respond(json(parent)) : notFound(res)
    }
    m = /^issues\/(\d+)\/dependencies\/blocked_by$/.exec(rest)
    if (m) {
      const blocked = issues.get(key(repo, Number(m[1])))
      if (!blocked) return notFound(res)
      return page(blocked.blockedBy.map((b) => issues.get(key(b.repo, b.number))).flatMap((i) => (i ? [json(i)] : [])))
    }
    m = /^git\/matching-refs\/heads\/(.*)$/.exec(rest)
    if (m) {
      const start = m[1] ?? ""
      return respond(
        [...branches.keys()]
          .filter((b) => b.startsWith(start))
          .sort()
          .map((b) => ({ ref: `refs/heads/${b}`, object: { sha: sha(b), type: "commit" } }))
      )
    }
    if (rest === "pulls") {
      // `head` is `owner:branch`; `state=all` lists closed and merged pulls too.
      const head = at.searchParams.get("head")
      const all = at.searchParams.get("state") === "all"
      return page(
        pulls
          .filter((p) => `${repo.split("/")[0]}:${p.head}` === head && (all || !p.merged))
          .map((p) => ({
            number: pullNumber(p),
            title: p.title ?? "",
            body: p.body ?? null,
            draft: p.draft ?? false,
            base: { ref: p.base ?? "main" },
            head: { ref: p.head },
            state: p.merged ? "closed" : "open",
            merged_at: p.merged ? "2026-12-01T12:00:00Z" : null
          }))
      )
    }
    m = /^compare\/(.+)\.\.\.(.+)$/.exec(rest)
    if (m) {
      const head = branches.get(m[2] ?? "")
      if (!head || m[1] !== "main") return notFound(res)
      return respond({ status: head.inBase ? "behind" : "ahead" })
    }
    return notFound(res)
  }

  /** A pull's number, shared with the issues' numbering as on GitHub. */
  function pullNumber(p: FakePull): number {
    if (p.number === undefined) p.number = Math.max(0, ...[...issues.values()].map((i) => i.number), ...pulls.map((q) => q.number ?? 0)) + 1
    return p.number
  }

  /** A write to an issue, or a pull's create and update; any change to an issue moves its `updated_at`. */
  function write(method: string, rest: string, body: Record<string, unknown>, res: ServerResponse): number {
    if (method === "POST" && rest === "pulls") {
      const str = (v: unknown) => (typeof v === "string" ? v : undefined)
      const head = str(body.head)
      if (!head || !str(body.title) || !str(body.base)) return send(res, 422, JSON.stringify({ message: "Validation Failed" }))
      if (pulls.some((p) => p.head === head && !p.merged)) {
        return send(res, 422, JSON.stringify({ message: `A pull request already exists for ${head}.` }))
      }
      const pull: FakePull = {
        head,
        merged: false,
        title: str(body.title),
        base: str(body.base),
        body: str(body.body) ?? null,
        draft: body.draft === true
      }
      pulls.push(pull)
      return send(res, 201, JSON.stringify({ number: pullNumber(pull), body: pull.body, draft: pull.draft }))
    }
    const pr = /^pulls\/(\d+)$/.exec(rest)
    if (method === "PATCH" && pr) {
      const pull = pulls.find((p) => pullNumber(p) === Number(pr[1]))
      if (!pull) return notFound(res)
      if (typeof body.body === "string") pull.body = body.body
      return send(res, 200, JSON.stringify({ number: pullNumber(pull), body: pull.body }))
    }
    const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [])
    if (method === "POST" && rest === "issues") {
      if (typeof body.title !== "string" || body.title === "") return send(res, 422, JSON.stringify({ message: "Validation Failed" }))
      const number =
        Math.max(0, ...[...issues.values()].filter((i) => i.repo === repo).map((i) => i.number), ...pulls.map((p) => p.number ?? 0)) + 1
      const created = fake.add({
        number,
        title: body.title,
        body: typeof body.body === "string" ? body.body : null,
        labels: strings(body.labels)
      })
      return send(res, 201, JSON.stringify(json(created)))
    }
    const link = /^issues\/(\d+)\/(sub_issues|dependencies\/blocked_by)$/.exec(rest)
    if (method === "POST" && link) {
      const target = issues.get(key(repo, Number(link[1])))
      const id = link[2] === "sub_issues" ? body.sub_issue_id : body.issue_id
      const other = [...issues.values()].find((i) => idOf(i) === id)
      if (!target || !other) return notFound(res)
      if (link[2] === "sub_issues") {
        if (other.parent !== undefined) return send(res, 422, JSON.stringify({ message: "The issue already has a parent." }))
        other.parent = target.number
        other.updatedAt = stamp()
      } else {
        target.blockedBy.push({ repo: other.repo, number: other.number })
        target.updatedAt = stamp()
      }
      return send(res, 201, JSON.stringify(json(target)))
    }
    const m = /^issues\/(\d+)(?:\/(comments|labels|assignees))?$/.exec(rest)
    const found = m ? issues.get(key(repo, Number(m[1]))) : undefined
    if (!m || !found) return notFound(res)
    const route = `${method} ${m[2] ?? ""}`
    if (route === "POST comments" && typeof body.body === "string") {
      found.comments.push(body.body)
      found.updatedAt = stamp()
      return send(res, 201, JSON.stringify({ body: body.body }))
    }
    if (route === "PUT labels") {
      found.labels = strings(body.labels)
      found.updatedAt = stamp()
      return send(res, 200, JSON.stringify(found.labels.map((name) => ({ name }))))
    }
    if (route === "PATCH ") {
      if (body.state === "open" || body.state === "closed") found.state = body.state
      if (typeof body.state_reason === "string") found.stateReason = body.state_reason
      if (typeof body.body === "string") found.body = body.body
      found.updatedAt = stamp()
      return send(res, 200, JSON.stringify(json(found)))
    }
    if (route === "POST assignees" || route === "DELETE assignees") {
      const named = strings(body.assignees)
      found.assignees =
        method === "POST"
          ? [...found.assignees, ...named.filter((a) => !found.assignees.includes(a))]
          : found.assignees.filter((a) => !named.includes(a))
      found.updatedAt = stamp()
      return send(res, method === "POST" ? 201 : 200, JSON.stringify(json(found)))
    }
    return send(res, 422, JSON.stringify({ message: "Validation Failed" }))
  }

  function paged(req: IncomingMessage, res: ServerResponse, at: URL, all: unknown[]): number {
    const perPage = Math.min(PER_PAGE_MAX, Number(at.searchParams.get("per_page") ?? PER_PAGE_DEFAULT))
    const page = Number(at.searchParams.get("page") ?? 1)
    const last = Math.max(1, Math.ceil(all.length / perPage))
    if (page < last) {
      const next = new URL(at)
      next.searchParams.set("page", String(page + 1))
      res.setHeader("link", `<${next}>; rel="next", <${new URL(`?per_page=${perPage}&page=${last}`, next)}>; rel="last"`)
    }
    return sendJson(req, res, all.slice((page - 1) * perPage, page * perPage))
  }

  function sendJson(req: IncomingMessage, res: ServerResponse, body: unknown): number {
    const text = JSON.stringify(body)
    const etag = `"${createHash("sha1").update(text).digest("hex")}"`
    res.setHeader("etag", etag)
    if (req.headers["if-none-match"] === etag) return send(res, 304, undefined)
    res.setHeader("content-type", "application/json; charset=utf-8")
    return send(res, 200, text)
  }

  const notFound = (res: ServerResponse) => send(res, 404, JSON.stringify({ message: "Not Found" }))

  function send(res: ServerResponse, status: number, text: string | undefined): number {
    res.statusCode = status
    res.end(text)
    return status
  }

  const record = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {})

  const sha = (text: string) => createHash("sha1").update(text).digest("hex")

  const fake: FakeGitHub = {
    url,
    repo,
    issues,
    branches,
    pulls,
    login: "ada",
    requests,
    failWith: undefined,
    failWhen: undefined,
    queued: [],
    issue(number, r = repo) {
      const found = issues.get(key(r, number))
      if (!found) throw new Error(`The fake has no ${key(r, number)}.`)
      return found
    },
    add(issue) {
      const full: FakeIssue = {
        repo,
        state: "open",
        labels: [],
        assignees: [],
        body: null,
        updatedAt: stamp(),
        parent: undefined,
        blockedBy: [],
        comments: [],
        ...issue
      }
      issues.set(key(full.repo, full.number), full)
      return full
    },
    seed(items, lanes = []) {
      issues.clear()
      branches.clear()
      pulls.length = 0
      fake.queued.length = 0
      fake.failWhen = undefined
      for (const item of items) {
        fake.add({
          number: item.number,
          title: item.title,
          state: item.status ?? "open",
          labels: [...(item.labels ?? [])],
          body: item.body ?? null,
          parent: item.parent,
          blockedBy: (item.blockedBy ?? []).map((number) => ({ repo, number }))
        })
      }
      // On GitHub the engine closes a lane's tickets once the lane is pushed.
      for (const lane of lanes) {
        branches.set(`spec-${lane.spec}-${lane.slug}`, { inBase: lane.merged ?? false })
        for (const n of lane.closed ?? []) fake.issue(n).state = "closed"
      }
    },
    close: () => new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())))
  }
  return fake
}
