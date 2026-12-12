/**
 * The GitHub tracker's REST client: `fetch` with the token, and ETag conditional requests cached
 * in memory per client, so a repeated read that GitHub answers `304 Not Modified` reuses the body
 * it cached (https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate).
 * A restart starts cold. Lists follow the `Link` header's `rel="next"`
 * (https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api).
 * Writes go uncached; a `422 Unprocessable Entity` (GitHub's validation failure) is `Invalid`.
 */
import { Invalid, Unavailable } from "../tracker.js"

interface Cached {
  readonly etag: string
  readonly body: unknown
  readonly next: string | undefined
}

interface Page {
  readonly body: unknown
  readonly next: string | undefined
}

export interface Rest {
  /** The JSON at `path` (under the API root), or `undefined` on 404 or 410. */
  get(path: string): Promise<unknown>
  /** Every item of a paginated list at `path`, or `undefined` on 404 or 410. */
  list(path: string): Promise<unknown[] | undefined>
  /** Sends `body` as JSON with `method`; the JSON answered (`null` when empty), or `undefined` on 404 or 410. */
  send(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body: unknown): Promise<unknown>
}

const API_VERSION = "2022-11-28"

const why = (e: unknown) => (e instanceof Error ? (e.cause instanceof Error ? `${e.message}: ${e.cause.message}` : e.message) : String(e))

/** The `rel="next"` URL of a `Link` header. */
const nextOf = (link: string | null): string | undefined => /<([^>]+)>;\s*rel="next"/.exec(link ?? "")?.[1]

export function rest(apiUrl: string, token: string): Rest {
  const root = apiUrl.replace(/\/+$/, "")
  const cache = new Map<string, Cached>()

  const headers = (): Record<string, string> => ({
    accept: "application/vnd.github+json",
    authorization: `Bearer ${token}`,
    "x-github-api-version": API_VERSION
  })

  async function call(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, init)
    } catch (e) {
      throw new Unavailable(`Can't reach GitHub at ${root}: ${why(e)}`)
    }
  }

  async function page(url: string): Promise<Page | undefined> {
    const cached = cache.get(url)
    const sent = headers()
    if (cached) sent["if-none-match"] = cached.etag
    const response = await call(url, { headers: sent })
    if (response.status === 304 && cached) return cached
    if (response.status === 404 || response.status === 410) return undefined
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
