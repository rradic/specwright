/**
 * Where an agent keeps its skills and the rules it loads by itself, as data (spec #70, ticket
 * #72): the Library scans by a layout, so another agent (Codex) is another layout, not new code.
 * Every path is `/`-separated; project paths are relative to the project root, global ones to the
 * user's home folder.
 */
export interface AgentLayout {
  /** The agent the layout describes, as sessions name it. */
  readonly agent: string
  readonly project: {
    /** The instructions file the agent loads from the project root and from any folder below it. */
    readonly instructions: string
    /** A folder whose `.md` files the agent loads into every one of its agents. */
    readonly rules: string
    /** A folder of skills, one folder each holding `skillFile`. */
    readonly skills: string
    /** A folder of slash commands, one `.md` each. */
    readonly commands: string
  }
  readonly global: {
    readonly instructions: string
    readonly rules: string
    readonly skills: string
    readonly commands: string
    /** The folder installed plugins live under; their skills are listed read-only. */
    readonly plugins: string
    /** A plugin's manifest, relative to the plugin's folder (the one holding `skills/`); its `name` names the plugin. */
    readonly pluginManifest: string
  }
  /** The file naming a skill inside its folder. */
  readonly skillFile: string
}

/** Claude Code's layout: `CLAUDE.md` and `.claude/` in the project, the same under `~/.claude/`. */
export const CLAUDE_CODE_LAYOUT: AgentLayout = {
  agent: "claude-code",
  project: { instructions: "CLAUDE.md", rules: ".claude/rules", skills: ".claude/skills", commands: ".claude/commands" },
  global: {
    instructions: ".claude/CLAUDE.md",
    rules: ".claude/rules",
    skills: ".claude/skills",
    commands: ".claude/commands",
    plugins: ".claude/plugins",
    pluginManifest: ".claude-plugin/plugin.json"
  },
  skillFile: "SKILL.md"
}
