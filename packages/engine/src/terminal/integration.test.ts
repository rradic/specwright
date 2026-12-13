import { spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { createShellCommands } from "./commands.js"
import { shellLaunch, writeShellIntegration } from "./integration.js"

const has = (program: string) => spawnSync("sh", ["-c", `command -v ${program}`]).status === 0

/** Runs `script` in `shell` started as the panel starts it, with a temp HOME holding `rc`, and reads its marks. */
async function run(shell: "bash" | "zsh", rc: Record<string, string>, script: string) {
  const root = await mkdtemp(join(tmpdir(), "sw-shell-"))
  const home = join(root, "home")
  const dir = join(root, "integration")
  await writeShellIntegration(dir)
  await mkdir(home)
  for (const [name, text] of Object.entries(rc)) await writeFile(join(home, name), text)
  const launch = shellLaunch(shell, dir)
  // Piped, not in a pty, zsh is interactive only when told.
  const args = shell === "zsh" ? [...launch.args, "-i"] : launch.args
  const { stdout, stderr } = spawnSync(launch.file, [...args], {
    input: script,
    encoding: "utf8",
    timeout: 10_000,
    env: { PATH: process.env.PATH ?? "", HOME: home, TERM: "dumb", ...launch.env }
  })
  const commands = createShellCommands({ now: () => 0 })
  commands.feed(stderr + stdout)
  const after = Object.fromEntries(await Promise.all(Object.keys(rc).map(async (name) => [name, await readFile(join(home, name), "utf8")])))
  return { commands, after }
}

describe("shell integration (#66)", () => {
  it("starts zsh from our ZDOTDIR and bash with our init file, and other shells as plain login shells", () => {
    expect(shellLaunch("/bin/zsh", "/i", "/u/dots")).toEqual({
      file: "/bin/zsh",
      args: ["-l"],
      env: { ZDOTDIR: "/i/zsh", SPECWRIGHT_USER_ZDOTDIR: "/u/dots" },
      integrated: true
    })
    expect(shellLaunch("/usr/local/bin/bash", "/i")).toEqual({
      file: "/usr/local/bin/bash",
      args: ["--init-file", "/i/bash/init.bash", "-i"],
      env: { SPECWRIGHT_LOGIN: "1" },
      integrated: true
    })
    expect(shellLaunch("/opt/homebrew/bin/fish", "/i")).toEqual({
      file: "/opt/homebrew/bin/fish",
      args: ["-l"],
      env: {},
      integrated: false
    })
  })

  it.skipIf(!has("bash"))("marks bash's commands after reading the user's login files, which it leaves as they were", async () => {
    const profile = 'export FROM_PROFILE=yes\nPS1="$ "\n'
    const { commands, after } = await run("bash", { ".bash_profile": profile }, 'echo "a;b" $FROM_PROFILE\nfalse\n\nexit\n')
    expect(commands.blocks().map(({ command, exitCode }) => ({ command, exitCode }))).toEqual([
      { command: 'echo "a;b" $FROM_PROFILE', exitCode: 0 },
      { command: "false", exitCode: 1 }
    ])
    expect(after).toEqual({ ".bash_profile": profile })
  })

  it.skipIf(!has("zsh"))("marks zsh's commands after reading the user's .zshrc, which it leaves as it was", async () => {
    const zshrc = "export FROM_ZSHRC=yes\n"
    const { commands, after } = await run("zsh", { ".zshrc": zshrc }, "echo $FROM_ZSHRC\nfalse\nexit\n")
    expect(commands.blocks().map(({ command, exitCode }) => ({ command, exitCode }))).toEqual([
      { command: "echo $FROM_ZSHRC", exitCode: 0 },
      { command: "false", exitCode: 1 }
    ])
    expect(after).toEqual({ ".zshrc": zshrc })
  })
})
