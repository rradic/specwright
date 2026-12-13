/**
 * The Library of sessions without a project (spec #70, ticket #80; brief §7): the Welcome window's.
 * It holds only the user's global items (global knowledge, global agent rules, the `~/.claude/`
 * rules and the user's and plugins' skills), and their inclusion for those sessions lives in
 * `app.db`, one settings row, because there is no project folder to hold a `local.yaml`. Listing,
 * reading and resolving are the project Library's own functions, given the stored settings.
 */
import { join } from "node:path"
import { defaultSkillInclusion, type Inclusion, type InclusionRole } from "@specwright/core"
import type { AppState } from "../app-state/app-state.js"
import { DEFAULT_ADR, DEFAULT_GLOSSARY, DEFAULT_KNOWLEDGE, type InclusionSettings, inclusionOf, PROJECT_DIR } from "../config.js"
import { Invalid } from "../tracker.js"
import { deleteDocument, type EditableTab, type SaveDocumentResult, saveDocument, watchLibrary } from "./edit.js"
import { type IncludedItem, type InclusionTab, type InclusionView, includedItems, inclusionKey, listInclusion } from "./inclusion.js"
import type { AgentLayout } from "./layout.js"
import {
  type KnowledgeDocument,
  type KnowledgeList,
  type KnowledgeSource,
  type LibraryScope,
  type LibraryTracker,
  listKnowledge,
  readKnowledge
} from "./library.js"
import { listRules, listSkills, type RuleItem, type RuleScope, readRule, readSkill, type SkillItem, type SkillScope } from "./rules.js"
import { listSkillInclusion, type SkillInclusionEntry, skillAllowlist, skillSetting } from "./skill-inclusion.js"

/** The `app.db` setting holding the inclusion: JSON `{ knowledge: { <name>: Inclusion }, skills: { <name>: Inclusion } }`. */
export const NO_PROJECT_INCLUSION = "library.noProjectInclusion"

export interface NoProjectSource {
  readonly home: string
  readonly state: Pick<AppState, "setting" | "saveSetting">
  readonly layout?: AgentLayout
}

/** The Library calls the Welcome window makes, and what chat reads for a session without a project. */
export interface NoProjectLibrary {
  knowledge(): Promise<KnowledgeList>
  knowledgeDocument(scope: LibraryScope, path: string): Promise<KnowledgeDocument>
  rules(): Promise<RuleItem[]>
  ruleDocument(scope: RuleScope, path: string): Promise<{ content: string; hash: string }>
  skills(): Promise<SkillItem[]>
  skillDocument(scope: SkillScope, path: string): Promise<{ content: string }>
  inclusion(): Promise<InclusionView>
  setInclusion(tab: InclusionTab, scope: LibraryScope, path: string, inclusion: Inclusion): Promise<void>
  skillInclusion(): Promise<SkillInclusionEntry[]>
  setSkillInclusion(scope: SkillScope, path: string, inclusion: Inclusion): Promise<void>
  /** Saves an edited global document or rule, refused with theirs when it changed since `hash`. */
  saveDocument(tab: EditableTab, scope: RuleScope, path: string, content: string, hash: string): Promise<SaveDocumentResult>
  /** Deletes a global document or rule, and its inclusion for sessions without a project. */
  deleteDocument(tab: EditableTab, scope: RuleScope, path: string): Promise<void>
  /** Calls `onChange` when a global file changes, however it changed; resolves to the function that stops it. */
  watch(onChange: () => void): Promise<() => void>
  /** Every global document and agent rule with its inclusion and content, for a session's knowledge (#77). */
  includedItems(): Promise<IncludedItem[]>
  /** The names of the skills included for any of `roles`: a session's allowlist (#78). */
  skillAllowlist(roles: readonly InclusionRole[]): Promise<string[]>
}

interface Stored {
  readonly knowledge: Record<string, Inclusion>
  readonly skills: Record<string, Inclusion>
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

const projectItem = () => new Invalid("A window without a project has only global items in its Library.")

export function noProjectLibrary({ home, state, layout }: NoProjectSource): NoProjectLibrary {
  /*
   * The project Library's functions scan a project root too; this one is never created, so they
   * find nothing there, and every answer is still filtered to the global scope.
   */
  const root = join(home, PROJECT_DIR, "no-project")
  const source: KnowledgeSource & { layout?: AgentLayout } = {
    root,
    home,
    paths: { adr: DEFAULT_ADR, glossary: DEFAULT_GLOSSARY, knowledge: DEFAULT_KNOWLEDGE },
    ...(layout === undefined ? {} : { layout })
  }

  /** The stored settings, parsed leniently: a row that doesn't parse reads as no settings, so defaults apply. */
  const read = (): Stored => {
    let value: unknown
    try {
      value = JSON.parse(state.setting(NO_PROJECT_INCLUSION) ?? "{}")
    } catch {
      value = {}
    }
    const section = (key: string, fallback?: Inclusion) => {
      const entries = isRecord(value) && isRecord(value[key]) ? value[key] : {}
      return Object.fromEntries(Object.entries(entries).map(([name, entry]) => [name, inclusionOf(entry, fallback)]))
    }
    return { knowledge: section("knowledge"), skills: section("skills", defaultSkillInclusion("global")) }
  }
  const write = (stored: Stored) => state.saveSetting(NO_PROJECT_INCLUSION, JSON.stringify(stored))
  const knowledgeSettings = (): InclusionSettings => ({ project: {}, global: read().knowledge })
  const skillSettings = (): InclusionSettings => ({ project: {}, global: read().skills })

  return {
    knowledge: async () => {
      const list = await listKnowledge(source)
      return { ...list, items: list.items.filter((i) => i.scope === "global") }
    },
    knowledgeDocument: async (scope, path) => {
      if (scope !== "global") throw projectItem()
      // A global document is never an ADR, so the tracker "Cited by" reads is never asked.
      const refuse = () => Promise.reject(projectItem())
      const tracker: LibraryTracker = { specs: refuse, spec: refuse, tickets: refuse, item: refuse }
      return readKnowledge({ ...source, tracker }, scope, path)
    },
    rules: async () => (await listRules(source)).filter((r) => r.scope === "global"),
    ruleDocument: async (scope, path) => {
      if (scope !== "global") throw projectItem()
      return readRule(source, scope, path)
    },
    skills: async () => (await listSkills(source)).filter((s) => s.scope !== "project"),
    skillDocument: async (scope, path) => {
      if (scope === "project") throw projectItem()
      return readSkill(source, scope, path)
    },
    inclusion: async () => {
      const view = await listInclusion(source, knowledgeSettings())
      return { ...view, items: view.items.filter((i) => i.scope === "global") }
    },
    setInclusion: async (tab, scope, path, inclusion) => {
      if (scope !== "global") throw projectItem()
      const key = await inclusionKey(source, tab, scope, path)
      const stored = read()
      write({ ...stored, knowledge: { ...stored.knowledge, [key]: inclusion } })
    },
    skillInclusion: async () => (await listSkillInclusion(source, skillSettings())).filter((s) => s.scope !== "project"),
    setSkillInclusion: async (scope, path, inclusion) => {
      if (scope === "project") throw projectItem()
      const { key, value } = await skillSetting(source, scope, path, inclusion)
      const stored = read()
      const { [key]: _, ...others } = stored.skills
      write({ ...stored, skills: value === undefined ? others : { ...others, [key]: value } })
    },
    saveDocument: (tab, scope, path, content, hash) => {
      if (scope !== "global") return Promise.reject(projectItem())
      return saveDocument(source, tab, scope, path, content, hash)
    },
    deleteDocument: async (tab, scope, path) => {
      if (scope !== "global") throw projectItem()
      // Only a listed document or agent rule has a key; a Claude-loaded rule has none.
      const key = await inclusionKey(source, tab, scope, path).catch(() => undefined)
      await deleteDocument(source, tab, scope, path)
      if (key === undefined) return
      const { [key]: _, ...others } = read().knowledge
      write({ ...read(), knowledge: others })
    },
    watch: (onChange) => watchLibrary(source, onChange),
    includedItems: async () => (await includedItems(source, knowledgeSettings())).filter((i) => i.scope === "global"),
    skillAllowlist: (roles) => skillAllowlist(source, roles, skillSettings())
  }
}
