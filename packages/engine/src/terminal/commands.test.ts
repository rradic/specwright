import { describe, expect, it } from "vitest"
import { createShellCommands, plainText } from "./commands.js"

const ESC = "\x1b"
const BEL = "\x07"
/** An OSC 133 mark as shell integration prints it. */
const mark = (body: string, end = BEL) => `${ESC}]133;${body}${end}`

function clock(start = 1_000) {
  const time = { now: start }
  return {
    now: () => time.now,
    advance: (ms: number) => {
      time.now += ms
    }
  }
}

describe("a shell's commands from its OSC 133 marks (#66)", () => {
  it("makes each command a block with its exit status and how long it ran", () => {
    const time = clock()
    const shell = createShellCommands({ now: time.now })
    shell.feed(`${mark("A")}~/shop $ ${mark("B")}`)
    shell.feed(`npm test\r\n${mark("C;cmdline_url=npm%20test")}`)
    shell.feed("1 failed\r\n")
    time.advance(2_500)
    shell.feed(`${mark("D;1")}${mark("A")}~/shop $ ${mark("B")}`)
    shell.feed(`ls\r\n${mark("C;cmdline_url=ls")}a.ts\r\n`)
    time.advance(40)
    shell.feed(mark("D;0", `${ESC}\\`))

    expect(shell.integrated).toBe(true)
    expect(shell.blocks()).toEqual([
      { command: "npm test", exitCode: 1, durationMs: 2_500 },
      { command: "ls", exitCode: 0, durationMs: 40 }
    ])
  })

  it("forwards the output with each command's end carrying its duration, so a panel that redraws later shows the same blocks", () => {
    const time = clock()
    const shell = createShellCommands({ now: time.now })
    const out = [shell.feed(`${mark("C;cmdline_url=make")}done\r\n`)]
    time.advance(1_234)
    out.push(shell.feed(`${mark("D;2")}$ `))
    expect(out.join("")).toBe(`${mark("C;cmdline_url=make")}done\r\n${mark("D;2;duration=1234")}$ `)
  })

  it("reads a mark split across chunks, holding back only its start until it is whole", () => {
    const time = clock()
    const shell = createShellCommands({ now: time.now })
    const out = [shell.feed(`${mark("C")}ok\r\n${ESC}]13`)]
    time.advance(5)
    out.push(shell.feed(`3;D;0${BEL}$ `))
    expect(out).toEqual([`${mark("C")}ok\r\n`, `${mark("D;0;duration=5")}$ `])
    expect(shell.blocks()).toEqual([{ command: "", exitCode: 0, durationMs: 5 }])
  })

  it("takes the command from what was typed after the prompt when the shell does not name it", () => {
    const shell = createShellCommands({ now: clock().now })
    shell.feed(`${mark("A")}$ ${mark("B")}git status\r\n${mark("C")}clean\r\n${mark("D;0")}`)
    expect(shell.blocks().map((b) => b.command)).toEqual(["git status"])
  })

  it("gives the last command's output as plain text, while it runs and once it ended", () => {
    const time = clock()
    const shell = createShellCommands({ now: time.now })
    shell.feed(`${mark("C;cmdline_url=echo%20hi")}hi\r\n${mark("D;0")}${mark("A")}$ ${mark("B")}`)
    expect(shell.last()).toEqual({ command: "echo hi", exitCode: 0, output: "hi" })
    shell.feed(`${mark("C;cmdline_url=pnpm%20test")}${ESC}[31mFAIL${ESC}[0m a.test.ts\r\n 3 passed`)
    expect(shell.last()).toEqual({ command: "pnpm test", output: "FAIL a.test.ts\n 3 passed" })
  })

  it("is a plain terminal for a shell without integration: no blocks, no last command, output untouched", () => {
    const shell = createShellCommands({ now: clock().now })
    const data = `${ESC}]0;title${BEL}$ ls\r\na.ts\r\n`
    expect(shell.feed(data)).toBe(data)
    expect(shell.integrated).toBe(false)
    expect(shell.blocks()).toEqual([])
    expect(shell.last()).toBeUndefined()
  })
})

describe("plain text of terminal output (#66)", () => {
  it("drops colours and other escapes, keeps what a line shows after a carriage return", () => {
    expect(plainText(`${ESC}[1;32mok${ESC}[0m\r\n10%\r50%\r100%\r\n${ESC}]0;t${BEL}end`)).toBe("ok\n100%\nend")
  })
})
