import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { loadProjectConfig, type ProjectConfig } from "./config.js"
import { type PromptRun, renderPrompt } from "./prompts/render.js"

let root: string

async function write(path: string, text: string) {
  await mkdir(join(root, path, ".."), { recursive: true })
  await writeFile(join(root, path), text)
}

/** A Python project: no package.json, its own gates and knowledge paths. */
async function pythonProject(): Promise<ProjectConfig> {
  await write(
    ".specwright/project.yaml",
    [
      "source: local",
      "base: trunk",
      "pr: none",
      "paths:",
      "  adr: architecture/decisions/",
      "  glossary: docs/terms.md",
      "build:",
      "  gates:",
      "    merge: [ruff check ., mypy src]",
      '    lane_end: [ruff check ., pytest, "git diff --stat {base}"]',
      ""
    ].join("\n")
  )
  return loadProjectConfig(root)
}

const implementer: PromptRun = {
  role: "implementer",
  issue: "# #7 Parse invoices\n\nRead a PDF invoice.",
  spec: "# #3 Spec: Invoicing",
  branch: "issue-7",
  base: "spec-3-invoicing",
  commits: "(none: a fresh start)"
}
const reviewer: PromptRun = {
  role: "reviewer",
  issue: implementer.issue,
  spec: implementer.spec,
  base: "spec-3-invoicing",
  decisions: "(none)"
}
const fixer: PromptRun = {
  role: "fixer",
  issue: implementer.issue,
  spec: implementer.spec,
  branch: "issue-7",
  base: "spec-3-invoicing",
  commits: "a1b2c3d Parse the header",
  findings: '{"findings": [{"severity": "hard", "where": "src/pdf.py:3", "finding": "No test."}]}'
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "specwright-prompts-"))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe("renderPrompt with the defaults", () => {
  it("fills the implementer's prompt from project.yaml and the run", async () => {
    const prompt = await renderPrompt(root, await pythonProject(), implementer)
    expect(prompt).toMatchObject({ role: "implementer", from: "default", unknown: [] })
    expect(prompt.text).toContain("Implement the ticket below on branch `issue-7`.")
    expect(prompt.text).toContain("<ticket>\n\n# #7 Parse invoices\n\nRead a PDF invoice.\n\n</ticket>")
    expect(prompt.text).toContain("<spec>\n\n# #3 Spec: Invoicing\n\n</spec>")
    expect(prompt.text).toContain("past `spec-3-invoicing`, newest first:\n\n(none: a fresh start)\n")
    expect(prompt.text).toContain("The glossary, `docs/terms.md`")
    expect(prompt.text).toContain("under\n   `architecture/decisions/`")
    expect(prompt.text).toContain("- `ruff check .`\n- `mypy src`")
    // `{base}` in a gate is the commit the work merges onto: the run's base here.
    expect(prompt.text).toContain("- `ruff check .`\n- `pytest`\n- `git diff --stat spec-3-invoicing`")
    // rules.md, inlined with its own placeholders filled.
    expect(prompt.text).toContain("grep the decision records\n  under `architecture/decisions/` and the glossary, `docs/terms.md`")
    expect(prompt.text).toContain("Co-Authored-By: Claude <noreply@anthropic.com>")
    expect(prompt.text).not.toMatch(/\{\{/)
  })

  it("fills the reviewer's prompt, decisions included", async () => {
    const prompt = await renderPrompt(root, await pythonProject(), { ...reviewer, decisions: "- d1: Keep the CLI?" })
    expect(prompt).toMatchObject({ role: "reviewer", from: "default", unknown: [] })
    expect(prompt.text).toContain("- Diff: `git diff spec-3-invoicing...HEAD`")
    expect(prompt.text).toContain("<decisions>\n\n- d1: Keep the CLI?\n\n</decisions>")
    expect(prompt.text).toContain("the glossary (`docs/terms.md`)")
    expect(prompt.text).not.toMatch(/\{\{/)
  })

  it("fills the fixer's prompt, findings included", async () => {
    const prompt = await renderPrompt(root, await pythonProject(), fixer)
    expect(prompt).toMatchObject({ role: "fixer", from: "default", unknown: [] })
    expect(prompt.text).toContain(`<findings>\n\n${fixer.role === "fixer" ? fixer.findings : ""}\n\n</findings>`)
    expect(prompt.text).toContain("since `spec-3-invoicing`, newest first.")
    expect(prompt.text).toContain("a1b2c3d Parse the header")
    expect(prompt.text).toContain("The merge gate:\n\n- `ruff check .`\n- `mypy src`")
    expect(prompt.text).toContain("Co-Authored-By: Claude <noreply@anthropic.com>")
    expect(prompt.text).not.toMatch(/\{\{/)
  })

  it("fills a gate's {base} from gateBase, the lane commit before the merge", async () => {
    const own = await renderPrompt(root, await pythonProject(), { ...implementer, gateBase: "abc1234" })
    expect(own.text).toContain("- `git diff --stat abc1234`")
  })

  it("derives the gates of a JS project from its package.json, and says when a gate is empty", async () => {
    await write("package.json", JSON.stringify({ scripts: { lint: "eslint .", test: "vitest run" } }))
    await write("package-lock.json", "{}")
    await write(".specwright/project.yaml", "source: local\nbase: main\npr: none\n")
    const prompt = await renderPrompt(root, await loadProjectConfig(root), implementer)
    expect(prompt.text).toContain("The glossary, `GLOSSARY.md`")
    expect(prompt.text).toContain("under\n   `docs/adr/`")
    expect(prompt.text).toContain("into `spec-3-invoicing`:\n\n(none)\n")
    expect(prompt.text).toContain("pull request:\n\n- `npm run test`\n")
  })

  it("never names a tool, a framework or a path of Specwright's own", async () => {
    const config = await pythonProject()
    for (const run of [implementer, reviewer, fixer]) {
      const { text } = await renderPrompt(root, config, run)
      expect(text).not.toMatch(
        /pnpm|electron|vitest|biome|packages\/|apps\/|CODING_STANDARDS|brief\.md|specwright|GLOSSARY\.md|docs\/adr|\.sandcastle/i
      )
    }
  })
})

describe("renderPrompt with a project's files", () => {
  it("uses .specwright/prompts/<role>.md over the default, for that role only", async () => {
    await write(".specwright/prompts/reviewer.md", "Review {{BASE}} for {{ISSUE}}. Gates:\n{{MERGE_GATE}}\n")
    const config = await pythonProject()
    const review = await renderPrompt(root, config, reviewer)
    expect(review).toEqual({
      role: "reviewer",
      from: "project",
      file: join(root, ".specwright", "prompts", "reviewer.md"),
      text: "Review spec-3-invoicing for # #7 Parse invoices\n\nRead a PDF invoice.. Gates:\n- `ruff check .`\n- `mypy src`\n",
      unknown: []
    })
    expect((await renderPrompt(root, config, implementer)).from).toBe("default")
  })

  it("uses .specwright/rules.md over the default rules", async () => {
    await write(".specwright/rules.md", "- Keep migrations in `{{ADR}}`'s order.")
    const prompt = await renderPrompt(root, await pythonProject(), fixer)
    expect(prompt.text).toContain("these rules:\n\n- Keep migrations in `architecture/decisions/`'s order.\n")
    expect(prompt.text).not.toContain("**Precedent first.**")
  })

  it("strips the Library's customize header before the prompt and the rules reach an agent (#74)", async () => {
    const header = `<!-- specwright: customized from ${"a".repeat(64)} -->`
    await write(".specwright/prompts/fixer.md", `${header}\nFix {{ISSUE}}.\n\n{{RULES}}\n`)
    await write(".specwright/rules.md", `${header}\n- Our rule.\n`)
    const prompt = await renderPrompt(root, await pythonProject(), fixer)
    expect(prompt.text).toBe(`Fix ${fixer.issue}.\n\n- Our rule.\n`)
  })

  it("keeps a header-shaped line that isn't the first", async () => {
    const line = `<!-- specwright: customized from ${"a".repeat(64)} -->`
    await write(".specwright/prompts/reviewer.md", `Review.\n${line}\n`)
    expect((await renderPrompt(root, await pythonProject(), reviewer)).text).toBe(`Review.\n${line}\n`)
  })

  it("reports anything shaped like a placeholder that nothing fills", async () => {
    await write(".specwright/prompts/reviewer.md", "{{issue}} {{ ISSUE }} {{Nope}}")
    const prompt = await renderPrompt(root, await pythonProject(), reviewer)
    expect(prompt.text).toBe("{{issue}} {{ ISSUE }} {{Nope}}")
    expect(prompt.unknown.map((u) => u.name)).toEqual(["issue", " ISSUE ", "Nope"])
  })

  it("leaves an unknown placeholder visible and reports it with its file", async () => {
    await write(".specwright/prompts/implementer.md", "Do {{ISSUE}} by {{DEADLINE}}.\n{{RULES}}\nFindings: {{FINDINGS}}")
    await write(".specwright/rules.md", "Ask {{OWNER}}.")
    const prompt = await renderPrompt(root, await pythonProject(), implementer)
    expect(prompt.text).toBe("Do # #7 Parse invoices\n\nRead a PDF invoice. by {{DEADLINE}}.\nAsk {{OWNER}}.\nFindings: {{FINDINGS}}")
    // FINDINGS is a fixer's placeholder: an implementer's run has none to give.
    expect(prompt.unknown).toEqual([
      { name: "DEADLINE", file: join(root, ".specwright", "prompts", "implementer.md") },
      { name: "FINDINGS", file: join(root, ".specwright", "prompts", "implementer.md") },
      { name: "OWNER", file: join(root, ".specwright", "rules.md") }
    ])
  })

  it("does not expand a placeholder that arrives inside a value", async () => {
    const prompt = await renderPrompt(root, await pythonProject(), { ...implementer, issue: "Mention {{RULES}} and {{ETA}} literally." })
    expect(prompt.text).toContain("<ticket>\n\nMention {{RULES}} and {{ETA}} literally.\n\n</ticket>")
    expect(prompt.unknown).toEqual([])
  })

  describe("{{KNOWLEDGE}} (#76, ADR 0008)", () => {
    const ui = { title: "How we build UI", path: ".specwright/agent-rules/ui.md", content: "# How we build UI\n\nUse the design tokens.\n" }

    it("fills each default prompt with each item's title, path and content", async () => {
      const config = await pythonProject()
      for (const run of [implementer, reviewer, fixer]) {
        const prompt = await renderPrompt(root, config, { ...run, knowledge: [ui] })
        expect(prompt.text).toContain('<knowledge title="How we build UI" path=".specwright/agent-rules/ui.md">')
        expect(prompt.text).toContain("Use the design tokens.")
        expect(prompt.unknown).toEqual([])
      }
    })

    it("fills it with an empty string when nothing applies, never leaving it visible", async () => {
      const config = await pythonProject()
      for (const run of [implementer, reviewer, fixer]) {
        const prompt = await renderPrompt(root, config, run)
        expect(prompt.text).not.toContain("{{KNOWLEDGE}}")
        expect(prompt.text).not.toContain("# KNOWLEDGE")
        expect(prompt.unknown).toEqual([])
      }
    })

    it("gives a customized prompt without the placeholder nothing, and still reports its unknown ones", async () => {
      await write(".specwright/prompts/reviewer.md", "Review {{BASE}} by {{DEADLINE}}.")
      const prompt = await renderPrompt(root, await pythonProject(), { ...reviewer, knowledge: [ui] })
      expect(prompt.text).toBe("Review spec-3-invoicing by {{DEADLINE}}.")
      expect(prompt.unknown.map((u) => u.name)).toEqual(["DEADLINE"])
    })
  })
})
