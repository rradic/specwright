import { expect, test } from "vitest"
import { laneDone } from "./lane-done.js"

test("own items count when closed; others only when closed on base", () => {
  const done = laneDone({
    own: [
      { number: 4, open: false },
      { number: 5, open: true }
    ],
    closedOnBase: new Set([5, 9])
  })
  expect([...done].sort()).toEqual([4, 9])
})
