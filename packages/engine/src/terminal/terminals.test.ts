import { describe, expect, it } from "vitest"
import { fakePtys } from "./pty.fake.js"
import { createTerminals, type TerminalEvent } from "./terminals.js"

function setup(scrollback?: number) {
  const ptys = fakePtys()
  const events: { project: string; event: TerminalEvent }[] = []
  const time = { now: 0 }
  const terminals = createTerminals({
    spawn: ptys.spawn,
    emit: (project, event) => events.push({ project, event }),
    now: () => time.now,
    ...(scrollback === undefined ? {} : { scrollback })
  })
  return { ptys, events, terminals, time }
}

describe("the terminal's shells (#65)", () => {
  it("opens several shells, each in the project's root, numbered in the order they opened", () => {
    const { ptys, terminals } = setup()
    const first = terminals.open("/work/shop", { cols: 100, rows: 20 })
    const second = terminals.open("/work/shop", { cols: 90, rows: 10 })
    expect(ptys.made.map((p) => p.options)).toEqual([
      { cwd: "/work/shop", cols: 100, rows: 20 },
      { cwd: "/work/shop", cols: 90, rows: 10 }
    ])
    expect([first.number, second.number]).toEqual([1, 2])
    expect(first.id).not.toEqual(second.id)
    expect(terminals.list("/work/shop").map((s) => s.id)).toEqual([first.id, second.id])
  })

  it("writes keys to and resizes only the shell they name", () => {
    const { ptys, terminals } = setup()
    const a = terminals.open("/p", { cols: 80, rows: 24 })
    const b = terminals.open("/p", { cols: 80, rows: 24 })
    terminals.write(b.id, "ls\r")
    terminals.resize(a.id, { cols: 120, rows: 30 })
    expect(ptys.made.map((p) => ({ written: p.written, sizes: p.sizes }))).toEqual([
      { written: [], sizes: [{ cols: 120, rows: 30 }] },
      { written: ["ls\r"], sizes: [] }
    ])
  })

  it("sends each shell's output to its project, counting how much it has sent", () => {
    const { ptys, events, terminals } = setup()
    const a = terminals.open("/p", { cols: 80, rows: 24 })
    const b = terminals.open("/q", { cols: 80, rows: 24 })
    ptys.made[0]?.data("$ ")
    ptys.made[1]?.data("% ")
    ptys.made[0]?.data("ls\r\n")
    expect(events).toEqual([
      { project: "/p", event: { kind: "output", shell: a.id, data: "$ ", end: 2 } },
      { project: "/q", event: { kind: "output", shell: b.id, data: "% ", end: 2 } },
      { project: "/p", event: { kind: "output", shell: a.id, data: "ls\r\n", end: 6 } }
    ])
  })

  it("lists a project's shells with their recent output, so a panel that mounts again redraws them", () => {
    const { ptys, terminals } = setup(8)
    const a = terminals.open("/p", { cols: 80, rows: 24 })
    terminals.open("/q", { cols: 80, rows: 24 })
    ptys.made[0]?.data("hello ")
    ptys.made[0]?.data("world\r\n")
    expect(terminals.list("/p")).toEqual([{ id: a.id, number: 1, output: " world\r\n", end: 13 }])
  })

  it("closes a shell by killing it, and closing the project's window closes all of its shells", () => {
    const { ptys, events, terminals } = setup()
    const a = terminals.open("/p", { cols: 80, rows: 24 })
    terminals.open("/p", { cols: 80, rows: 24 })
    const other = terminals.open("/q", { cols: 80, rows: 24 })
    terminals.close(a.id)
    expect(ptys.made.map((p) => p.killed)).toEqual([true, false, false])
    terminals.closeAll("/p")
    expect(ptys.made.map((p) => p.killed)).toEqual([true, true, false])
    expect(terminals.list("/p")).toEqual([])
    expect(terminals.list("/q").map((s) => s.id)).toEqual([other.id])
    // A closed shell's late output reaches no one, and keys to it go nowhere.
    ptys.made[0]?.data("late")
    terminals.write(a.id, "x")
    expect(events).toEqual([])
    expect(ptys.made[0]?.written).toEqual([])
  })

  it("tells the project when a shell exits by itself, and forgets it", () => {
    const { ptys, events, terminals } = setup()
    const a = terminals.open("/p", { cols: 80, rows: 24 })
    ptys.made[0]?.exit(0)
    expect(events).toEqual([{ project: "/p", event: { kind: "exit", shell: a.id, code: 0 } }])
    expect(terminals.list("/p")).toEqual([])
  })

  it("numbers a new shell after the project's last one, even once earlier ones closed", () => {
    const { terminals } = setup()
    const a = terminals.open("/p", { cols: 80, rows: 24 })
    terminals.open("/p", { cols: 80, rows: 24 })
    terminals.close(a.id)
    expect(terminals.open("/p", { cols: 80, rows: 24 }).number).toBe(3)
    expect(terminals.open("/q", { cols: 80, rows: 24 }).number).toBe(1)
  })
})

const mark = (body: string) => `\x1b]133;${body}\x07`

describe("⌘I's output of a shell (#66)", () => {
  it("is the last command's output as plain text when the shell runs with integration", () => {
    const { ptys, events, terminals, time } = setup()
    const a = terminals.open("/p", { cols: 80, rows: 24 })
    ptys.made[0]?.data(`${mark("A")}$ ${mark("B")}`)
    ptys.made[0]?.data(`${mark("C;cmdline_url=pnpm%20test")}\x1b[31m1 failed\x1b[0m\r\n`)
    time.now = 900
    ptys.made[0]?.data(`${mark("D;1")}${mark("A")}$ ${mark("B")}`)
    expect(terminals.lastOutput(a.id)).toEqual({ source: "command", command: "pnpm test", exitCode: 1, text: "1 failed" })
    // The panel gets each command's end with its duration, and `end` counts what it got.
    const sent = events.map((e) => (e.event.kind === "output" ? e.event.data : "")).join("")
    expect(sent).toContain(mark("D;1;duration=900"))
    expect(events.at(-1)?.event).toMatchObject({ end: sent.length })
  })

  it("is the shell's last 200 lines without integration", () => {
    const { ptys, terminals } = setup()
    const a = terminals.open("/p", { cols: 80, rows: 24 })
    expect(terminals.lastOutput(a.id)).toBeUndefined()
    const lines = Array.from({ length: 250 }, (_, i) => `line ${i + 1}`)
    ptys.made[0]?.data(`${lines.join("\r\n")}\r\n$ `)
    const output = terminals.lastOutput(a.id)
    expect(output?.source).toBe("lines")
    const shown = output?.text.split("\n") ?? []
    expect(shown).toHaveLength(200)
    expect(shown[0]).toBe("line 52")
    expect(shown.at(-1)).toBe("$")
  })
})

describe("a prepared command (#68)", () => {
  const command = "git merge-tree --write-tree --name-only spec-50-build main"

  it("opens a new shell and types the command on its input line once the shell shows its prompt, without a newline", () => {
    const { ptys, terminals } = setup()
    const shell = terminals.open("/work/shop", { cols: 80, rows: 24 }, command)
    expect(ptys.made[0]?.options.cwd).toBe("/work/shop")
    // Keys sent before the shell reads its input line could be lost: nothing is typed yet.
    expect(ptys.made[0]?.written).toEqual([])
    ptys.made[0]?.data("$ ")
    ptys.made[0]?.data("more")
    expect(ptys.made[0]?.written).toEqual([command])
    expect(ptys.made[0]?.written.join("")).not.toMatch(/[\r\n]/)
    // The panel labels it, also when it mounts again.
    expect(shell.prepared).toBe(command)
    expect(terminals.list("/work/shop")[0]?.prepared).toBe(command)
  })

  it("drops the label at the user's first input, also when the shell lists again", () => {
    const { ptys, terminals } = setup()
    const shell = terminals.open("/work/shop", { cols: 80, rows: 24 }, command)
    ptys.made[0]?.data("$ ")
    terminals.write(shell.id, "\r")
    expect(terminals.list("/work/shop")[0]?.prepared).toBeUndefined()
  })

  it("treats an empty command as none: nothing typed, no label", () => {
    const { ptys, terminals } = setup()
    const shell = terminals.open("/work/shop", { cols: 80, rows: 24 }, "")
    ptys.made[0]?.data("$ ")
    expect(ptys.made[0]?.written).toEqual([])
    expect(shell.prepared).toBeUndefined()
  })

  it("refuses a command with a line break, which would run by itself, and opens no shell", () => {
    const { ptys, terminals } = setup()
    expect(() => terminals.open("/p", { cols: 80, rows: 24 }, "git status\nrm -rf x")).toThrow(/line break/)
    expect(() => terminals.open("/p", { cols: 80, rows: 24 }, "git status\r")).toThrow(/line break/)
    expect(ptys.made).toEqual([])
  })
})
