import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeClock } from "../clock.fake.js"
import { rest } from "./http.js"

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("the GitHub REST client", () => {
  it("fails a read or a write GitHub answers 401 as Unauthorized, so the host can mark the account", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 }))
    const client = rest("https://api.github.com", "gho_revoked", { clock: fakeClock("2026-12-13T10:00:00Z"), onWait: () => {} })

    await expect(client.get("/repos/acme/shop/issues/1")).rejects.toMatchObject({ _tag: "Unauthorized" })
    await expect(client.send("POST", "/repos/acme/shop/issues/1/comments", { body: "hi" })).rejects.toMatchObject({ _tag: "Unauthorized" })
  })
})
