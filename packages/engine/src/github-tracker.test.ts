import { afterAll, beforeAll, describe, expect, test } from "vitest"
import { type FakeGitHub, fakeGitHub } from "./github/server.fake.js"
import { type Conflict, githubTracker, type Tracker } from "./index.js"
import { trackerContract } from "./tracker.contract.js"

let fake: FakeGitHub
beforeAll(async () => {
  fake = await fakeGitHub("acme/widgets")
})
afterAll(() => fake.close())

const tracker = (): Tracker => githubTracker({ repo: "acme/widgets", token: "t0ken", base: "main", apiUrl: fake.url })

trackerContract(
  "github",
  async (items, lanes) => {
    fake.seed(items, lanes)
    return tracker()
  },
  { numbering: false, lanesInReads: false }
)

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

    test("subscribe is Unavailable until it is built", async () => {
      specWithTicket()
      expect(await tagOf(tracker().subscribe(() => {}))).toBe("Unavailable")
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
})
