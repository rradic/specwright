import { afterAll, beforeAll, describe, expect, test } from "vitest"
import { trackerToolsContract } from "./chat/tracker-tools.contract.js"
import { fakeClock } from "./clock.fake.js"
import { type FakeGitHub, fakeGitHub } from "./github/server.fake.js"
import { type Change, type Conflict, type GitHubTrackerOptions, githubTracker, RateLimited } from "./index.js"
import { trackerContract } from "./tracker.contract.js"

let fake: FakeGitHub
beforeAll(async () => {
  fake = await fakeGitHub("acme/widgets")
})
afterAll(() => fake.close())

const tracker = (more: Partial<GitHubTrackerOptions> = {}) =>
  githubTracker({ repo: "acme/widgets", token: "t0ken", base: "main", apiUrl: fake.url, ...more })

trackerContract(
  "github",
  async (items, lanes) => {
    fake.seed(items, lanes)
    return tracker()
  },
  { numbering: false, lanesInReads: false }
)

trackerToolsContract("github", async (items, lanes) => {
  fake.seed(items, lanes)
  return tracker()
})

const MINUTE = 60_000

const tagOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => "resolved",
    (e: unknown) => (e as { _tag?: unknown })._tag
  )

/** Spec #1 with ticket #2; #2 is blocked by `blockers`. */
function specWithTicket(blockers: { repo: string; number: number }[] = []): void {
  fake.seed([])
  fake.add({ number: 1, title: "Spec: Ticket graph", labels: ["spec"], body: "## Problem\n" })
  fake.add({ number: 2, title: "Read the DAG", parent: 1, labels: ["ticket", "ready-for-agent"], body: "It.\n", blockedBy: blockers })
}

describe("GitHub tracker", () => {
  test("create that fails adding a blocker closes the new issue as not planned (#62)", async () => {
    specWithTicket()
    fake.failWhen = (method, path) => (method === "POST" && path.includes("/dependencies/blocked_by") ? 500 : undefined)
    expect(await tagOf(tracker().create({ title: "Zoom", body: "Zoom.\n", labels: ["ticket"], parent: 1, blockedBy: [2] }))).toBe(
      "Unavailable"
    )
    const created = fake.issue(3)
    expect([created.title, created.state, created.stateReason]).toEqual(["Zoom", "closed", "not_planned"])
  })

  test("the assignee is the owner, and every request carries the token", async () => {
    specWithTicket()
    fake.issue(2).assignees = ["ada"]
    fake.requests.length = 0
    expect((await tracker().tickets(1)).value.map((t) => t.owner)).toEqual(["ada"])
    expect(fake.requests.length).toBeGreaterThan(0)
    expect(new Set(fake.requests.map((r) => r.authorization))).toEqual(new Set(["Bearer t0ken"]))
  })

  test("a repeated read sends If-None-Match, and the 304 gives back the cached value", async () => {
    specWithTicket()
    const github = tracker()
    const first = await github.item(2)
    fake.requests.length = 0
    expect(await github.item(2)).toEqual(first)
    expect(fake.requests.length).toBeGreaterThan(0)
    expect(fake.requests.every((r) => r.status === 304 && r.ifNoneMatch !== undefined)).toBe(true)

    // A change on GitHub gives a new ETag, so the next read sees it.
    fake.issue(2).title = "Read the DAG again"
    expect((await github.item(2)).value.ticket.title).toBe("Read the DAG again")
  })

  test("a spec with more sub-issues than one page holds reads them all", async () => {
    fake.seed([])
    fake.add({ number: 1, title: "Spec: Big", labels: ["spec"] })
    for (let n = 2; n <= 131; n++) fake.add({ number: n, title: `T${n}`, parent: 1, labels: ["ticket"] })
    const { value } = await tracker().tickets(1)
    expect(value.length).toBe(130)
    expect(value.at(-1)?.number).toBe(131)
  })

  describe("a blocker in another repo (external-blocker)", () => {
    test("closed, it counts as done: dropped from blockedBy, with a warning", async () => {
      specWithTicket([
        { repo: "acme/widgets", number: 3 },
        { repo: "acme/gears", number: 7 }
      ])
      fake.add({ number: 3, title: "Local blocker", parent: 1, labels: ["ticket"] })
      fake.add({ repo: "acme/gears", number: 7, title: "Gear", state: "closed" })
      const { value, diagnostics } = await tracker().tickets(1)
      expect(value.find((t) => t.number === 2)?.blockedBy).toEqual([3])
      expect(diagnostics.map((d) => [d.item, d.level, d.kind])).toEqual([[2, "warning", "external-blocker"]])
      expect(diagnostics[0]?.reason).toContain("acme/gears#7")
    })

    test("open, it is not done: the ticket is left out of builds with an error until it closes", async () => {
      specWithTicket([{ repo: "acme/gears", number: 7 }])
      fake.add({ repo: "acme/gears", number: 7, title: "Gear", state: "open" })
      const github = tracker()
      const { diagnostics } = await github.item(2)
      expect(diagnostics.map((d) => [d.item, d.level, d.kind])).toEqual([[2, "error", "external-blocker"]])

      fake.issue(7, "acme/gears").state = "closed"
      expect((await github.item(2)).diagnostics.map((d) => d.level)).toEqual(["warning"])
    })
  })

  describe("done (ADR 0002)", () => {
    test("another spec's closed ticket with no lane counts as done: its lane is gone or never was", async () => {
      fake.seed([
        { number: 1, title: "Spec: A", labels: ["spec"] },
        { number: 2, title: "A1", parent: 1, status: "closed" },
        { number: 4, title: "Spec: B", labels: ["spec"] },
        { number: 5, title: "B1", parent: 4, blockedBy: [2] }
      ])
      expect([...(await tracker().done(4))]).toEqual([2])
    })

    test("a missing spec is NotFound", async () => {
      fake.seed([])
      expect(await tagOf(tracker().done(1))).toBe("NotFound")
    })
  })

  describe("failures", () => {
    test("a 5xx is Unavailable", async () => {
      specWithTicket()
      fake.failWith = 502
      try {
        expect(await tagOf(tracker().item(2))).toBe("Unavailable")
        expect(await tagOf(tracker().tickets(1))).toBe("Unavailable")
      } finally {
        fake.failWith = undefined
      }
    })

    test("a network failure is Unavailable", async () => {
      const unreachable = githubTracker({ repo: "acme/widgets", token: "t", base: "main", apiUrl: "http://127.0.0.1:1" })
      expect(await tagOf(unreachable.spec(1))).toBe("Unavailable")
    })

    test("a 403 that isn't a rate limit is Unavailable at once", async () => {
      specWithTicket()
      fake.queued.push({ status: 403, body: { message: "Resource not accessible by integration" } })
      const clock = fakeClock("2026-12-01T12:00:00Z")
      expect(await tagOf(tracker({ clock }).item(2))).toBe("Unavailable")
      expect(clock.pending()).toEqual([])
    })

    test("a pull request is not an item", async () => {
      fake.seed([])
      fake.add({ number: 9, title: "A PR", pullRequest: true })
      expect(await tagOf(tracker().item(9))).toBe("NotFound")
    })
  })

  describe("writes", () => {
    test("comment adds the text as a comment on the issue", async () => {
      specWithTicket()
      await tracker().comment(2, "Failed: the merge gate is red.")
      expect(fake.issue(2).comments).toEqual(["Failed: the merge gate is red."])
    })

    test("editBody after someone else's edit is a Conflict carrying our body and theirs", async () => {
      specWithTicket()
      const github = tracker()
      const { value } = await github.item(2)
      // Someone edits the issue on github.com after our read.
      await githubTracker({ repo: "acme/widgets", token: "other", base: "main", apiUrl: fake.url }).editBody(2, "Theirs.\n", value.hash)
      const error = await github.editBody(2, "Ours.\n", value.hash).then(
        () => undefined,
        (e: unknown) => e as Conflict
      )
      expect(error?._tag).toBe("Conflict")
      expect([error?.ours, error?.theirs]).toEqual(["Ours.\n", "Theirs.\n"])
      expect(fake.issue(2).body).toBe("Theirs.\n")
    })

    test("claim assigns the user GET /user names; release removes only that user", async () => {
      specWithTicket()
      fake.login = "grace"
      try {
        fake.issue(2).assignees = ["ada"]
        const github = tracker()
        await github.claim(2)
        expect(fake.issue(2).assignees).toEqual(["ada", "grace"])
        await github.release(2)
        expect(fake.issue(2).assignees).toEqual(["ada"])
      } finally {
        fake.login = "ada"
      }
    })

    test("renumber is Invalid: GitHub numbers can't collide", async () => {
      specWithTicket()
      expect(await tagOf(tracker().renumber(2))).toBe("Invalid")
    })
  })

  describe("landed", () => {
    test("a lane whose pull request was merged has landed, though its tip isn't in main (a squash)", async () => {
      specWithTicket()
      fake.branches.set("spec-1-ticket-graph", { inBase: false })
      fake.pulls.push({ head: "spec-1-ticket-graph", merged: true })
      expect(await tracker().landed(1)).toBe(true)
    })

    test("a lane merged into main by hand, with no pull request, has landed", async () => {
      specWithTicket()
      fake.branches.set("spec-1-ticket-graph", { inBase: true })
      expect(await tracker().landed(1)).toBe(true)
    })

    test("a lane with an open pull request and work main lacks has not landed; no lane has not either", async () => {
      specWithTicket()
      expect(await tracker().landed(1)).toBe(false)
      fake.branches.set("spec-1-ticket-graph", { inBase: false })
      fake.pulls.push({ head: "spec-1-ticket-graph", merged: false })
      expect(await tracker().landed(1)).toBe(false)
    })
  })

  describe("rate limits", () => {
    const start = "2026-12-01T12:00:00Z"

    test("a primary limit waits until x-ratelimit-reset, tells onWait when, then retries", async () => {
      specWithTicket()
      const clock = fakeClock(start)
      const waits: string[] = []
      // The reset is 12:10:00 UTC, in epoch seconds.
      fake.queued.push({ status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1796127000" } })
      fake.requests.length = 0
      const read = tracker({ clock, onWait: (until) => waits.push(until) }).item(2)
      await clock.sleeping()
      expect(waits).toEqual(["2026-12-01T12:10:00.000Z"])
      expect(clock.pending()).toEqual([Date.parse("2026-12-01T12:10:00Z")])
      expect(fake.requests.length).toBe(1)

      clock.advance(10 * MINUTE)
      expect((await read).value.ticket.title).toBe("Read the DAG")
      expect(fake.requests[1]?.path).toBe(fake.requests[0]?.path)
    })

    test("a 429 with retry-after waits that many seconds", async () => {
      specWithTicket()
      const clock = fakeClock(start)
      const waits: string[] = []
      fake.queued.push({ status: 429, headers: { "retry-after": "90" } })
      const read = tracker({ clock, onWait: (until) => waits.push(until) }).item(2)
      await clock.sleeping()
      expect(waits).toEqual(["2026-12-01T12:01:30.000Z"])
      clock.advance(90_000)
      expect((await read).value.ticket.number).toBe(2)
    })

    test("a secondary limit with no header waits 60 s, then twice as long each time it repeats", async () => {
      specWithTicket()
      const clock = fakeClock(start)
      const waits: string[] = []
      const secondary = { status: 403, body: { message: "You have exceeded a secondary rate limit." } }
      fake.queued.push(secondary, secondary)
      const read = tracker({ clock, onWait: (until) => waits.push(until) }).item(2)
      await clock.sleeping()
      clock.advance(MINUTE)
      await clock.sleeping()
      clock.advance(2 * MINUTE)
      expect((await read).value.ticket.number).toBe(2)
      expect(waits).toEqual(["2026-12-01T12:01:00.000Z", "2026-12-01T12:03:00.000Z"])
    })

    test("a reset more than 15 minutes away is Unavailable without waiting", async () => {
      specWithTicket()
      const clock = fakeClock(start)
      const waits: string[] = []
      // 12:15:01 UTC: one second past the cut-off.
      fake.queued.push({ status: 429, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1796127301" } })
      expect(await tagOf(tracker({ clock, onWait: (until) => waits.push(until) }).item(2))).toBe("Unavailable")
      expect(waits).toEqual([])
      expect(clock.pending()).toEqual([])
    })

    test("the cut-off is a RateLimited carrying when the limit lifts", async () => {
      specWithTicket()
      fake.queued.push({ status: 429, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1796127301" } })
      const error = await tracker({ clock: fakeClock(start) })
        .item(2)
        .catch((e: unknown) => e)
      expect(error).toBeInstanceOf(RateLimited)
      expect((error as RateLimited).until).toBe(new Date(1796127301 * 1000).toISOString())
    })

    test("secondary limits that keep coming end in Unavailable once the backoff passes 15 minutes", async () => {
      specWithTicket()
      const clock = fakeClock(start)
      const secondary = { status: 429 }
      fake.queued.push(secondary, secondary, secondary, secondary, secondary)
      const read = tagOf(tracker({ clock }).item(2))
      // 1, 2, 4 and 8 minutes; the fifth would be 16.
      for (const minutes of [1, 2, 4, 8]) {
        await clock.sleeping()
        clock.advance(minutes * MINUTE)
      }
      expect(await read).toBe("Unavailable")
    })
  })

  describe("subscribe: polling", () => {
    const start = "2026-12-01T12:00:00Z"
    const polls = () => fake.requests.filter((r) => r.path.startsWith("/repos/acme/widgets/issues?"))

    async function polling(pollInterval = 5000) {
      specWithTicket()
      fake.add({ number: 3, title: "Another", parent: 1, labels: ["ticket"] })
      // Last changed an hour before the subscription.
      for (const n of [1, 2, 3]) fake.issue(n).updatedAt = "2026-12-01T11:00:00Z"
      const clock = fakeClock(start)
      const github = tracker({ clock, pollInterval })
      const seen: Change[] = []
      const stop = await github.subscribe((c) => seen.push(c))
      await clock.sleeping()
      fake.requests.length = 0
      /** Lets one interval pass and waits for the poll it starts to end. */
      const tick = async () => {
        clock.advance(pollInterval)
        await clock.sleeping()
      }
      return { clock, github, seen, stop, tick }
    }

    test("reports only the issues updated since the last poll, at the interval set", async () => {
      const { clock, seen, stop, tick } = await polling()
      try {
        expect(clock.pending()).toEqual([Date.parse(start) + 5000])
        await tick()
        expect(seen).toEqual([])
        expect(polls().length).toBe(1)

        fake.issue(2).updatedAt = "2026-12-01T12:00:07Z"
        await tick()
        expect(seen).toEqual([{ files: true, refs: false, items: [2] }])

        fake.issue(3).updatedAt = "2026-12-01T12:00:12Z"
        await tick()
        expect(seen.at(-1)).toEqual({ files: true, refs: false, items: [3] })
        expect(seen.length).toBe(2)
      } finally {
        stop()
      }
    })

    test("a poll GitHub answers 304 reports nothing", async () => {
      const { seen, stop, tick } = await polling()
      try {
        fake.issue(2).updatedAt = "2026-12-01T12:00:07Z"
        await tick()
        await tick()
        await tick()
        expect(seen.length).toBe(1)
        expect(polls().at(-1)?.status).toBe(304)
      } finally {
        stop()
      }
    })

    test("the interval defaults to 20 s", async () => {
      specWithTicket()
      const clock = fakeClock(start)
      const stop = await tracker({ clock }).subscribe(() => {})
      await clock.sleeping()
      expect(clock.pending()).toEqual([Date.parse(start) + 20_000])
      stop()
    })

    test("pausing stops polls; refresh polls once even while paused; resuming polls again", async () => {
      const { github, seen, stop, tick } = await polling()
      try {
        github.pause()
        fake.issue(2).updatedAt = "2026-12-01T12:00:07Z"
        await tick()
        await tick()
        expect(polls()).toEqual([])
        expect(seen).toEqual([])

        await github.refresh()
        expect(polls().length).toBe(1)
        expect(seen).toEqual([{ files: true, refs: false, items: [2] }])

        github.resume()
        fake.issue(3).updatedAt = "2026-12-01T12:00:20Z"
        await tick()
        expect(seen.at(-1)?.items).toEqual([3])
      } finally {
        stop()
      }
    })

    test("after stop, no poll is made and nothing is reported", async () => {
      const { clock, seen, stop } = await polling()
      stop()
      expect(clock.pending()).toEqual([])
      fake.issue(2).updatedAt = "2026-12-01T12:00:07Z"
      clock.advance(60_000)
      expect(polls()).toEqual([])
      expect(seen).toEqual([])
    })
  })
})
