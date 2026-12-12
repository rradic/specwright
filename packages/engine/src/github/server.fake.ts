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
 * (https://docs.github.com/en/rest/commits/commits#compare-two-commits) and conditional requests
 * (https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate).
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
  labels: string[]
  assignee: string | undefined
  body: string | null
  updatedAt: string
  /** The parent issue's number, in the same repo. */
  parent: number | undefined
  blockedBy: { readonly repo: string; readonly number: number }[]
  pullRequest?: boolean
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

export interface FakeGitHub {
  /** The API root to hand the tracker as `apiUrl`. */
  readonly url: string
  readonly repo: string
  /** Every issue, keyed `owner/name#number`. */
  readonly issues: Map<string, FakeIssue>
  readonly branches: Map<string, FakeBranch>
  readonly requests: FakeRequest[]
  /** While set, every request is answered with this status and no body. */
  failWith: number | undefined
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
  const requests: FakeRequest[] = []
  let clock = Date.parse("2026-12-01T10:00:00Z")
  const key = (r: string, n: number) => `${r}#${n}`

  const server = createServer((req, res) => {
    const status = answer(req, res)
    requests.push({
      method: req.method ?? "GET",
      path: req.url ?? "",
      ifNoneMatch: req.headers["if-none-match"],
      authorization: req.headers.authorization,
      status
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const json = (i: FakeIssue) => ({
    url: `${url}/repos/${i.repo}/issues/${i.number}`,
    repository_url: `${url}/repos/${i.repo}`,
    number: i.number,
    title: i.title,
    state: i.state,
    labels: i.labels.map((name) => ({ name })),
    assignee: i.assignee === undefined ? null : { login: i.assignee },
    assignees: i.assignee === undefined ? [] : [{ login: i.assignee }],
    body: i.body,
    updated_at: i.updatedAt,
    ...(i.pullRequest ? { pull_request: { url: `${url}/repos/${i.repo}/pulls/${i.number}` } } : {})
  })

  function answer(req: IncomingMessage, res: ServerResponse): number {
    if (fake.failWith !== undefined) return send(res, fake.failWith, undefined)
    const at = new URL(req.url ?? "/", url)
    const prefix = `/repos/${repo}/`
    if (req.method !== "GET" || !at.pathname.startsWith(prefix)) return notFound(res)
    const rest = decodeURIComponent(at.pathname.slice(prefix.length))
    const respond = (body: unknown) => sendJson(req, res, body)
    const page = (all: unknown[]) => paged(req, res, at, all)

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
    m = /^compare\/(.+)\.\.\.(.+)$/.exec(rest)
    if (m) {
      const head = branches.get(m[2] ?? "")
      if (!head || m[1] !== "main") return notFound(res)
      return respond({ status: head.inBase ? "behind" : "ahead" })
    }
    return notFound(res)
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

  const sha = (text: string) => createHash("sha1").update(text).digest("hex")

  const fake: FakeGitHub = {
    url,
    repo,
    issues,
    branches,
    requests,
    failWith: undefined,
    issue(number, r = repo) {
      const found = issues.get(key(r, number))
      if (!found) throw new Error(`The fake has no ${key(r, number)}.`)
      return found
    },
    add(issue) {
      clock += 60_000
      const full: FakeIssue = {
        repo,
        state: "open",
        labels: [],
        assignee: undefined,
        body: null,
        updatedAt: new Date(clock).toISOString().replace(/\.\d+Z$/, "Z"),
        parent: undefined,
        blockedBy: [],
        ...issue
      }
      issues.set(key(full.repo, full.number), full)
      return full
    },
    seed(items, lanes = []) {
      issues.clear()
      branches.clear()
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
