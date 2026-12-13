import { chmod, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { loginShellPath } from "./shell-path.js"

describe("loginShellPath", () => {
  it("reads the PATH the user's login shell sets, past whatever its startup files print", async () => {
    const dir = await mkdtemp(join(tmpdir(), "specwright-shell-"))
    const shell = join(dir, "fake-shell")
    // A login shell whose profile prints a banner and puts ~/.local/bin on the PATH.
    await writeFile(shell, `#!/bin/sh\necho "Welcome back"\nPATH="/home/me/.local/bin:/usr/bin" exec /bin/sh -c "$2"\n`)
    await chmod(shell, 0o755)
    expect(await loginShellPath(shell)).toBe("/home/me/.local/bin:/usr/bin")
  })

  it("gives nothing when the shell cannot run", async () => {
    expect(await loginShellPath("/no/such/shell")).toBeUndefined()
  })
})
