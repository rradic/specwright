import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"
import type { Inclusion, InclusionTab, InclusionView, LibraryScope, RuleScope, SkillInclusionEntry, SkillScope } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { problemsKey } from "./problems"

/**
 * The project's knowledge as the engine's Library module scanned it (#71). In these Library hooks,
 * `null` is the Welcome window's Library: global items only, their inclusion for sessions without a project (#80).
 */
export function useKnowledge(project: string | null) {
  const bridge = useBridge()
  return useQuery({ queryKey: ["knowledge", project], queryFn: () => bridge.knowledge(project) })
}

export const knowledgeDocumentKey = (project: string | null, scope: LibraryScope, path: string) =>
  ["knowledgeDocument", project, scope, path] as const
export const ruleDocumentKey = (project: string | null, scope: RuleScope, path: string) => ["ruleDocument", project, scope, path] as const

/** A knowledge document with an ADR's status, Cited by and glossary terms (#71). */
export function useKnowledgeDocument(project: string | null, scope: LibraryScope, path: string) {
  const bridge = useBridge()
  return useQuery({
    queryKey: knowledgeDocumentKey(project, scope, path),
    queryFn: () => bridge.knowledgeDocument({ project, scope, path })
  })
}

/** The Library's rules in their three groups (#72). */
export function useRules(project: string | null) {
  const bridge = useBridge()
  return useQuery({ queryKey: ["rules", project], queryFn: () => bridge.rules(project) })
}

/** A rule's text for Preview (#72). */
export function useRuleDocument(project: string | null, scope: RuleScope, path: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: ruleDocumentKey(project, scope, path), queryFn: () => bridge.ruleDocument({ project, scope, path }) })
}

/** The Library's skills and commands by scope (#72). */
export function useSkills(project: string | null) {
  const bridge = useBridge()
  return useQuery({ queryKey: ["skills", project], queryFn: () => bridge.skills(project) })
}

/** A skill's text for Preview (#72). */
export function useSkillDocument(project: string | null, scope: SkillScope, path: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: ["skillDocument", project, scope, path], queryFn: () => bridge.skillDocument({ project, scope, path }) })
}

/** Every document's and agent rule's inclusion and each role's Always tokens (#75). */
export function useInclusion(project: string | null) {
  const bridge = useBridge()
  return useQuery({ queryKey: ["inclusion", project], queryFn: () => bridge.inclusion(project) })
}

/** What "set an inclusion" changes: one document or agent rule. */
export interface InclusionChange {
  readonly tab: InclusionTab
  readonly scope: LibraryScope
  readonly path: string
  readonly inclusion: Inclusion
}

/**
 * Sets an item's inclusion optimistically (brief §5): the list shows it at once and goes back,
 * with the reason on the mutation's error, if the write fails. The estimate and Problems read again
 * once it settles. Changes run one after another, so the last one wins.
 */
export function useSetInclusion(project: string | null) {
  const bridge = useBridge()
  const client = useQueryClient()
  const key = ["inclusion", project]
  return useMutation({
    scope: { id: `inclusion:${project}` },
    mutationFn: (change: InclusionChange) => bridge.setInclusion({ project, ...change }),
    onMutate: async (change) => {
      await client.cancelQueries({ queryKey: key })
      const before = client.getQueryData<InclusionView>(key)
      if (before)
        client.setQueryData<InclusionView>(key, {
          ...before,
          items: before.items.map((i) =>
            i.tab === change.tab && i.scope === change.scope && i.path === change.path ? { ...i, inclusion: change.inclusion } : i
          )
        })
      return { before }
    },
    onError: (_error, _change, context) => {
      if (context?.before) client.setQueryData(key, context.before)
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: key })
      // The Welcome window (`null`, #80) has no Problems and no roles map.
      if (project === null) return
      void client.invalidateQueries({ queryKey: problemsKey(project) })
      void client.invalidateQueries({ queryKey: rolesMapKey(project) })
    }
  })
}

export const rolesMapKey = (project: string) => ["rolesMap", project] as const

/** Whether `.specwright/roles.md` drifted from the settings and whether `CLAUDE.md` imports it (#79). */
export function useRolesMap(project: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: rolesMapKey(project), queryFn: () => bridge.rolesMap(project) })
}

/** "Add to CLAUDE.md" (#79): appends the import line on the user's click, then reads the map's state again. */
export function useAddRolesImport(project: string) {
  const bridge = useBridge()
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => bridge.addRolesImport(project),
    onSettled: () => void client.invalidateQueries({ queryKey: rolesMapKey(project) })
  })
}

/** "Regenerate" (#79): rewrites `.specwright/roles.md` from the settings, then reads the map's state and Problems again. */
export function useRegenerateRolesMap(project: string) {
  const bridge = useBridge()
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => bridge.regenerateRolesMap(project),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: rolesMapKey(project) })
      void client.invalidateQueries({ queryKey: problemsKey(project) })
    }
  })
}

/** Every skill's inclusion, the default where none is set (#78). */
export function useSkillInclusion(project: string | null) {
  const bridge = useBridge()
  return useQuery({ queryKey: ["skillInclusion", project], queryFn: () => bridge.skillInclusion(project) })
}

/** One skill's switch and roles, as the Skills tab sends it. */
export interface SkillInclusionChange {
  readonly scope: SkillScope
  readonly path: string
  readonly inclusion: Inclusion
}

/** Sets a skill's inclusion optimistically (brief §5), going back with the reason on the mutation's error if the write fails. */
export function useSetSkillInclusion(project: string | null) {
  const bridge = useBridge()
  const client = useQueryClient()
  const key = ["skillInclusion", project]
  return useMutation({
    scope: { id: `skillInclusion:${project}` },
    mutationFn: (change: SkillInclusionChange) => bridge.setSkillInclusion({ project, ...change }),
    onMutate: async (change) => {
      await client.cancelQueries({ queryKey: key })
      const before = client.getQueryData<readonly SkillInclusionEntry[]>(key)
      if (before)
        client.setQueryData<readonly SkillInclusionEntry[]>(
          key,
          before.map((i) => (i.scope === change.scope && i.path === change.path ? { ...i, inclusion: change.inclusion } : i))
        )
      return { before }
    },
    onError: (_error, _change, context) => {
      if (context?.before) client.setQueryData(key, context.before)
    },
    onSettled: () => void client.invalidateQueries({ queryKey: key })
  })
}

/** The Library's reads a file written, created or deleted can change. */
const LIBRARY_QUERIES = new Set([
  "knowledge",
  "knowledgeDocument",
  "rules",
  "ruleDocument",
  "skills",
  "skillDocument",
  "inclusion",
  "skillInclusion",
  "rolesMap"
])

/** Reads the project's Library again: its lists, the documents open and the inclusion estimate. */
export const invalidateLibrary = (client: QueryClient, project: string | null) =>
  client.invalidateQueries({
    predicate: (q) => typeof q.queryKey[0] === "string" && LIBRARY_QUERIES.has(q.queryKey[0]) && q.queryKey[1] === project
  })

/** While mounted, a file changed outside the app under the Library's folders (#73) reads the Library again at once. */
export function useLibraryChanges(project: string | null) {
  const bridge = useBridge()
  const client = useQueryClient()
  useEffect(() => bridge.on("libraryChanged", () => void invalidateLibrary(client, project)), [bridge, client, project])
}
