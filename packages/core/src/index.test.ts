import { expect, test } from "vitest"
import { PACKAGE } from "./index.js"

test("the workspace builds and tests run", () => {
  expect(PACKAGE).toBe("@specwright/core")
})
