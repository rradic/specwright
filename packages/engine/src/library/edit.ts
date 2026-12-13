/**
 * Editing the Library in place (spec #70, ticket #73): Save with the brief §5 check (a hash of the
 * content taken at read; on a mismatch, theirs and their hash so the renderer shows the diff with
 * Overwrite / Load theirs), "New" for a doc or an agent rule, project or global, and Delete. Every
 * write goes to the working tree uncommitted. Only listed knowledge and rules are written: never a
 * skill, a plugin's skill or one of the engine's default prompts. `watchLibrary` tells a subscriber
 * when a file under the Library's folders changes outside the app, as the local source's watcher does.
 */
import { type FSWatcher, watch as fsWatch } from "node:fs"
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { deleteInclusionSetting, PROJECT_DIR } from "../config.js"
import { Invalid } from "../tracker.js"
import { contentHash } from "./hash.js"
import { listed } from "./inclusion.js"
import { CLAUDE_CODE_LAYOUT } from "./layout.js"
import { GLOBAL_KNOWLEDGE, type KnowledgeSource, type LibraryScope } from "./library.js"
import { regenerateRolesMap } from "./roles-map.js"
import { AGENT_RULES, listRules, listSkills, type RuleScope } from "./rules.js"

/** The Library tabs whose items can be edited. */
export type EditableTab = "knowledge" | "rules"

/** What "New" creates. */
export type NewKind = "doc" | "rule"

/** A document or rule as its tab lists it. */
export interface DocumentRef {
  readonly tab: EditableTab
  readonly scope: LibraryScope
  readonly path: string
}

export type SaveDocumentResult =
  | { readonly ok: true; readonly hash: string }
  | { readonly ok: false; readonly theirs: string; readonly hash: string }

/** A listed, editable item's file; `Invalid` for anything else. `deletable`: a build prompt is reverted, not deleted. */
async function editable(
  source: KnowledgeSource,
  tab: EditableTab,
  scope: RuleScope,
  path: string
): Promise<{ file: string; deletable: boolean; settingKey?: string }> {
  const { root, home } = source
  if (scope === "engine") throw new Invalid("The engine's default prompts are not edited in the Library.")
  const item = (await listed(source)).find((i) => i.tab === tab && i.scope === scope && i.path === path)
  if (tab === "knowledge") {
    if (item === undefined) throw new Invalid(`${path} is not knowledge in the Library.`)
    return { file: item.file, deletable: true, settingKey: item.key }
  }
  const rule = (await listRules({ root, home })).find((r) => r.scope === scope && r.path === path)
  if (rule === undefined) throw new Invalid(`${path} is not a rule in the Library.`)
  if (rule.group === "build") return { file: join(scope === "project" ? root : home, path), deletable: false }
  if (rule.group === "claude") return { file: join(scope === "project" ? root : home, path), deletable: true }
  return { file: join(scope === "project" ? root : home, path), deletable: true, settingKey: item?.key }
}

/** Writes `content` when the file still hashes to `hash`; otherwise answers theirs and leaves the file alone. */
export async function saveDocument(
  source: KnowledgeSource,
  tab: EditableTab,
  scope: RuleScope,
  path: string,
  content: string,
  hash: string
): Promise<SaveDocumentResult> {
  const { file } = await editable(source, tab, scope, path)
  const theirs = await readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") throw new Invalid(`${path} was deleted outside the app; copy your text before closing the editor.`)
    throw e
  })
  const current = contentHash(theirs)
  if (current !== hash) return { ok: false, theirs, hash: current }
  await writeFile(file, content)
  // A title edited here changes the map; a map not yet generated stays so.
  await regenerateRolesMap(source, { onlyIfPresent: true })
  return { ok: true, hash: contentHash(content) }
}

/** A name as a file name: lower case, words joined by `-`. */
function fileNameOf(name: string): string {
  const trimmed = name.trim().replace(/\.md$/i, "")
  if (/[\\/]/.test(trimmed) || trimmed.startsWith(".")) throw new Invalid(`A name can't hold a path: ${name}`)
  const slug = trimmed
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
  if (slug === "") throw new Invalid("A new document needs a name.")
  return `${slug}.md`
}

/**
 * "New": a doc under the first `paths.knowledge` folder or `~/.specwright/knowledge/`, a rule under
 * `.specwright/agent-rules/` or `~/.specwright/agent-rules/`, holding its name as a heading. Never
 * over an existing file. There is no new ADR: ADRs come from grilling.
 */
export async function createDocument(source: KnowledgeSource, scope: LibraryScope, kind: NewKind, name: string): Promise<DocumentRef> {
  const fileName = fileNameOf(name)
  const { root, home, paths } = source
  let ref: DocumentRef
  let file: string
  if (kind === "doc") {
    if (scope === "project") {
      const folder = paths.knowledge[0]
      if (folder === undefined) throw new Invalid("The project has no knowledge folder (paths.knowledge) to put a doc in.")
      const path = join(folder, fileName).split(/[\\/]/).join("/")
      ref = { tab: "knowledge", scope, path }
      file = join(root, path)
    } else {
      ref = { tab: "knowledge", scope, path: fileName }
      file = join(home, GLOBAL_KNOWLEDGE, fileName)
    }
  } else {
    const path = `${AGENT_RULES}/${fileName}`
    ref = { tab: "rules", scope, path }
    file = join(scope === "project" ? root : home, path)
  }
  await mkdir(dirname(file), { recursive: true })
  try {
    await writeFile(file, `# ${name.trim().replace(/\.md$/i, "")}\n`, { flag: "wx" })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new Invalid(`${ref.path} already exists.`)
    throw e
  }
  await regenerateRolesMap(source, { onlyIfPresent: true })
  return ref
}

/** Deletes a listed doc or rule (a Claude-loaded one too) and its inclusion; never a skill or a build prompt. */
export async function deleteDocument(source: KnowledgeSource, tab: EditableTab, scope: RuleScope, path: string): Promise<void> {
  const { file, deletable, settingKey } = await editable(source, tab, scope, path)
  if (!deletable) throw new Invalid(`${path} is a build prompt: revert it to the default instead.`)
  await rm(file)
  if (settingKey !== undefined && scope !== "engine") await deleteInclusionSetting(source.root, scope, settingKey)
  await regenerateRolesMap(source, { onlyIfPresent: true })
}

/** A burst of events (an editor's save) within this window is one notification. */
const DEBOUNCE_MS = 100

const isDirectory = (path: string) =>
  stat(path).then(
    (s) => s.isDirectory(),
    () => false
  )

/** The folders the Library reads, each watched with everything below it, and the folders whose own `.md` files it reads. */
async function watchedFolders(source: KnowledgeSource): Promise<{ bases: string[]; folders: string[] }> {
  const { root, home, paths } = source
  const { project, global } = CLAUDE_CODE_LAYOUT
  // What the Library lists outside those folders: nested CLAUDE.md files, what they import, plugin skills.
  const [rules, skills] = await Promise.all([listRules({ root, home }), listSkills({ root, home })])
  const listedDirs = [
    ...rules.flatMap((r) => (r.group === "claude" ? [dirname(join(r.scope === "project" ? root : home, r.path))] : [])),
    ...skills.flatMap((s) => (s.scope === "plugin" ? [dirname(join(home, s.path))] : []))
  ]
  return {
    bases: [root, join(root, PROJECT_DIR), dirname(join(root, paths.glossary)), join(home, dirname(global.instructions)), ...listedDirs],
    folders: [
      join(root, paths.adr),
      ...paths.knowledge.map((k) => join(root, k)),
      join(root, AGENT_RULES),
      join(root, PROJECT_DIR, "prompts"),
      join(root, project.rules),
      join(root, project.skills),
      join(root, project.commands),
      join(home, GLOBAL_KNOWLEDGE),
      join(home, AGENT_RULES),
      join(home, global.rules),
      join(home, global.skills),
      join(home, global.commands)
    ]
  }
}

/**
 * Watches the Library's folders and calls `onChange` (debounced) when anything under them changes.
 * A folder that doesn't exist yet is waited for on its nearest existing parent; the watchers are
 * opened again after every change, so a folder created later is watched from then on. Resolves to
 * a function that closes every watcher.
 */
export async function watchLibrary(source: KnowledgeSource, onChange: () => void): Promise<() => void> {
  const watchers: FSWatcher[] = []
  let timer: NodeJS.Timeout | undefined
  let closed = false

  const closeAll = () => {
    for (const w of watchers.splice(0)) w.close()
  }
  const note = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (closed) return
      void arm().then(() => {
        if (!closed) onChange()
      })
    }, DEBOUNCE_MS)
  }
  const open = (path: string, recursive: boolean, accept: (name: string | null) => boolean) => {
    try {
      const w = fsWatch(path, { recursive }, (_event, name) => {
        if (accept(name)) note()
      })
      w.on("error", () => {
        w.close()
        note()
      })
      watchers.push(w)
    } catch {
      // Gone between the check and the watch: the next change re-arms.
    }
  }
  const arm = async () => {
    const { bases, folders } = await watchedFolders(source)
    const targets: { path: string; recursive: boolean; accept: (name: string | null) => boolean }[] = []
    const markdown = (name: string | null) => name === null || name.toLowerCase().endsWith(".md")
    for (const base of new Set(bases)) if (await isDirectory(base)) targets.push({ path: base, recursive: false, accept: markdown })
    for (const folder of new Set(folders)) {
      if (await isDirectory(folder)) {
        targets.push({ path: folder, recursive: true, accept: () => true })
        continue
      }
      // Wait on the nearest existing parent for the folder on the way down to appear.
      let child = folder
      let parent = dirname(folder)
      while (parent !== dirname(parent) && !(await isDirectory(parent))) {
        child = parent
        parent = dirname(parent)
      }
      const next = basename(child)
      targets.push({ path: parent, recursive: false, accept: (name) => name === null || name === next })
    }
    if (closed) return
    closeAll()
    for (const t of targets) open(t.path, t.recursive, t.accept)
  }

  await arm()
  return () => {
    closed = true
    clearTimeout(timer)
    closeAll()
  }
}
