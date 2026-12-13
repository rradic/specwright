import { useQuery } from "@tanstack/react-query"
import type { LibraryScope, RuleScope, SkillScope } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"

/** The project's knowledge as the engine's Library module scanned it (#71). */
export function useKnowledge(project: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: ["knowledge", project], queryFn: () => bridge.knowledge(project) })
}

/** A knowledge document with an ADR's status, Cited by and glossary terms (#71). */
export function useKnowledgeDocument(project: string, scope: LibraryScope, path: string) {
  const bridge = useBridge()
  return useQuery({
    queryKey: ["knowledgeDocument", project, scope, path],
    queryFn: () => bridge.knowledgeDocument({ project, scope, path })
  })
}

/** The Library's rules in their three groups (#72). */
export function useRules(project: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: ["rules", project], queryFn: () => bridge.rules(project) })
}

/** A rule's text for Preview (#72). */
export function useRuleDocument(project: string, scope: RuleScope, path: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: ["ruleDocument", project, scope, path], queryFn: () => bridge.ruleDocument({ project, scope, path }) })
}

/** The Library's skills and commands by scope (#72). */
export function useSkills(project: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: ["skills", project], queryFn: () => bridge.skills(project) })
}

/** A skill's text for Preview (#72). */
export function useSkillDocument(project: string, scope: SkillScope, path: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: ["skillDocument", project, scope, path], queryFn: () => bridge.skillDocument({ project, scope, path }) })
}
