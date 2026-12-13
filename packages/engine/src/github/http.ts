/**
 * The GitHub tracker's REST client: `fetch` with the token, and ETag conditional requests cached
 * in memory per client, so a repeated read that GitHub answers `304 Not Modified` reuses the body
 * it cached (https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate).
 * A restart starts cold. Lists follow the `Link` header's `rel="next"`
 * (https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api).
 * Writes go uncached; a `422 Unprocessable Entity` (GitHub's validation failure) is `Invalid`. A
 * `401 Unauthorized` (a revoked or expired token) is `Unauthorized`, so the host can mark the account.
 *
 * A rate limit is waited out, then the request is retried
 * (https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#exceeding-the-rate-limit):
 * a 403 or 429 with `retry-after` waits that many seconds; with `x-ratelimit-remaining: 0`, until
 * `x-ratelimit-reset`; any other 429, or a 403 whose message names a rate limit (a secondary
 * limit), waits 60 s, doubled each time it repeats for the same request. A wait longer than 15
 * minutes fails with `Unavailable` at once, without waiting.
 */
import type { Clock } from "../clock.js"
import { Invalid, RateLimited, Unauthorized, Unavailable } from "../tracker.js"

interface Cached {
  readonly etag: string
  readonly body: unknown
  readonly next: string | undefined
}

interface Page {
  readonly body: unknown
  readonly next: string | undefined
}

export interface Limits {
  readonly clock: Clock
  /** Told when a rate-limit wait starts, with the ISO instant it ends. */
  readonly onWait: (until: string) => void
}

/** The longest rate-limit wait; one further away fails with `Unavailable`. */
export const MAX_WAIT_MS = 15 * 60_000

/** A secondary limit with neither header waits at least this, doubled on each repeat. */
const SECONDARY_WAIT_MS = 60_000

export interface Rest {
  /** The JSON at `path` (under the API root), or `undefined` on 404 or 410. */
  get(path: string): Promise<unknown>
  /** Every item of a paginated list at `path`, or `undefined` on 404 or 410. */
  list(path: string): Promise<unknown[] | undefined>
  /** Sends `body` as JSON with `method`; the JSON answered (`null` when empty), or `undefined` on 404 or 410. */
  send(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body: unknown): Promise<unknown>
}

const API_VERSION = "2022-11-28"

/** A JSON value as an object; `{}` when it is none. */
export const record = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {})

const why = (e: unknown) => (e instanceof Error ? (e.cause instanceof Error ? `${e.message}: ${e.cause.message}` : e.message) : String(e))

/** The `rel="next"` URL of a `Link` header. */
const nextOf = (link: string | null): string | undefined => /<([^>]+)>;\s*rel="next"/.exec(link ?? "")?.[1]

/** A reset already past (clocks skew) still waits this long, so a stale header can't spin. */
const MIN_RESET_WAIT_MS = 1000

const seconds = (header: string | null): number | undefined => (header !== null && /^\d+$/.test(header.trim()) ? Number(header) : undefined)

/**
 * The wait in ms a rate-limited answer asks for, and whether it is a headerless secondary limit
 * (whose wait backs off); `undefined` when the answer isn't a rate limit.
 */
async function rateLimitWait(response: Response, now: number, backoffs: number): Promise<{ wait: number; backoff: boolean } | undefined> {
  if (response.status !== 403 && response.status !== 429) return undefined
  const retryAfter = seconds(response.headers.get("retry-after"))
  if (retryAfter !== undefined) return { wait: retryAfter * 1000, backoff: false }
  const reset = seconds(response.headers.get("x-ratelimit-reset"))
  if (response.headers.get("x-ratelimit-remaining") === "0" && reset !== undefined) {
    return { wait: Math.max(MIN_RESET_WAIT_MS, reset * 1000 - now), backoff: false }
  }
  if (response.status === 403) {
    const message = record(await response.json().catch(() => undefined)).message
    if (typeof message !== "string" || !/rate limit/i.test(message)) return undefined
  }
  return { wait: SECONDARY_WAIT_MS * 2 ** backoffs, backoff: true }
}

const unauthorized = (what: string) =>
  new Unauthorized(`GitHub refused the token for ${what} (401): reconnect the GitHub account in Settings → Accounts.`)

export function rest(apiUrl: string, token: string, limits: Limits): Rest {
  const root = apiUrl.replace(/\/+$/, "")
  const cache = new Map<string, Cached>()
  const { clock } = limits

  /** The response to `url`, once GitHub answers it with anything but a rate limit. */
  async function call(url: string, init: RequestInit): Promise<Response> {
    for (let backoffs = 0; ; ) {
      let response: Response
      try {
        response = await fetch(url, init)
      } catch (e) {
        throw new Unavailable(`Can't reach GitHub at ${root}: ${why(e)}`)
      }
      const now = clock.now()
      const limited = await rateLimitWait(response, now, backoffs)
      if (limited === undefined) return response
      const { wait } = limited
      const until = new Date(now + wait).toISOString()
      if (wait > MAX_WAIT_MS) throw new RateLimited(`GitHub's rate limit holds requests until ${until}, more than 15 minutes away.`, until)
      if (limited.backoff) backoffs++
      limits.onWait(until)
      await clock.sleep(wait)
    }
  }

  const headers = (): Record<string, string> => ({
    accept: "application/vnd.github+json",
    authorization: `Bearer ${token}`,
    "x-github-api-version": API_VERSION
  })

  async function page(url: string): Promise<Page | undefined> {
    const cached = cache.get(url)
    const sent = headers()
    if (cached) sent["if-none-match"] = cached.etag
    const response = await call(url, { headers: sent })
    if (response.status === 304 && cached) return cached
    if (response.status === 404 || response.status === 410) return undefined
    if (response.status === 401) throw unauthorized(url)
    if (!response.ok) throw new Unavailable(`GitHub answered ${response.status} for ${url}.`)
    let body: unknown
    try {
      body = await response.json()
    } catch (e) {
      throw new Unavailable(`GitHub sent a body that isn't JSON for ${url}: ${why(e)}`)
    }
    const next = nextOf(response.headers.get("link"))
    const etag = response.headers.get("etag")
    if (etag) cache.set(url, { etag, body, next })
    return { body, next }
  }

  return {
    async send(method, path, body) {
      const url = `${root}${path}`
      const response = await call(url, {
        method,
        headers: { ...headers(), "content-type": "application/json" },
        body: JSON.stringify(body)
      })
      if (response.status === 404 || response.status === 410) return undefined
      if (response.status === 401) throw unauthorized(`${method} ${url}`)
      if (response.status === 422) throw new Invalid(`GitHub refused ${method} ${path}: ${await response.text()}`)
      if (!response.ok) throw new Unavailable(`GitHub answered ${response.status} for ${method} ${url}.`)
      const text = await response.text()
      try {
        return text === "" ? null : (JSON.parse(text) as unknown)
      } catch (e) {
        throw new Unavailable(`GitHub sent a body that isn't JSON for ${method} ${url}: ${why(e)}`)
      }
    },
    get: async (path) => (await page(`${root}${path}`))?.body,
    async list(path) {
      const items: unknown[] = []
      let url: string | undefined = `${root}${path}${path.includes("?") ? "&" : "?"}per_page=100`
      for (let first = true; url !== undefined; first = false) {
        const got = await page(url)
        if (got === undefined) {
          if (first) return undefined
          throw new Unavailable(`A page of ${path} went missing while reading it.`)
        }
        if (!Array.isArray(got.body)) throw new Unavailable(`GitHub sent no list for ${path}.`)
        items.push(...got.body)
        url = got.next
      }
      return items
    }
  }
}
