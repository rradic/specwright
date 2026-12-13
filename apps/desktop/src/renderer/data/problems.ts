import { useQuery } from "@tanstack/react-query"
import { useBridge } from "../bridge/BridgeProvider"

export const problemsKey = (project: string) => ["problems", project] as const

/**
 * The project's problems for the terminal panel's Problems tab (#67). Read again when the tracker
 * changes and when a gate reports or a run starts or ends, which can turn a lane's last gate red or green.
 */
export function useProblems(project: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: problemsKey(project), queryFn: () => bridge.problems(project) })
}
