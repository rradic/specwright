import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { Prerequisite } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"

/** The query key of what the project's repository lacks from git before a lane can build. */
export const prerequisitesKey = (project: string) => ["gitPrerequisites", project] as const

/** What the project's folder lacks from git (a repository, an identity, a first commit); rechecked on window focus. */
export function useGitPrerequisites(project: string) {
  const bridge = useBridge()
  return useQuery<readonly Prerequisite[]>({
    queryKey: prerequisitesKey(project),
    queryFn: () => bridge.gitPrerequisites(project),
    retry: false
  })
}

/** "Create initial commit"; the prerequisites are read again once it lands, or fails. */
export function useCreateInitialCommit(project: string) {
  const bridge = useBridge()
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => bridge.createInitialCommit(project),
    onSettled: () => client.invalidateQueries({ queryKey: prerequisitesKey(project) })
  })
}
