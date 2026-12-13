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
    /** The agent's record of installed plugins: JSON `{ plugins: { "<name>@<marketplace>": [{ installPath }] } }`. */
    readonly installedPlugins: string
    /** The agent's settings file; its `enabledPlugins` maps `<name>@<marketplace>` to whether the plugin is on. */
    readonly settings: string
    /** The folder inside an installed plugin holding its skills, one folder each. */
    readonly pluginSkills: string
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
    installedPlugins: ".claude/plugins/installed_plugins.json",
    settings: ".claude/settings.json",
    pluginSkills: "skills"
  },
  skillFile: "SKILL.md"
}
