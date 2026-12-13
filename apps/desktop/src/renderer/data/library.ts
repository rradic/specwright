import { useQuery } from "@tanstack/react-query"
import type { LibraryScope } from "../../shared/bridge"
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
