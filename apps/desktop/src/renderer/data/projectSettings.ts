import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { OnboardingAnswers, ProjectSettingsView } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"

/** The query key of a project's Settings → Project. */
export const projectSettingsKey = (project: string) => ["projectSettings", project] as const

/** The project's config as Settings → Project edits it: onboarding's questions and the values it settled. */
export function useProjectSettings(project: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: projectSettingsKey(project), queryFn: () => bridge.projectSettings(project) })
}

/** The view as it will read once `change` is saved, shown before the write finishes. */
function withChange(view: ProjectSettingsView, change: OnboardingAnswers): ProjectSettingsView {
  const { maxParallel, readyBy, models, ...answers } = change
  return {
    ...view,
    questions: view.questions.map((q) => {
      const answer = q.id === "claude" ? undefined : answers[q.id]
      return answer === undefined ? q : { ...q, answer }
    }),
    settled: {
      maxParallel: maxParallel ?? view.settled.maxParallel,
      readyBy: readyBy ?? view.settled.readyBy,
      models: { ...view.settled.models, ...models }
    }
  }
}

/**
 * Saves a change to `project.yaml`: the screen shows it at once, the engine's saved view replaces
 * the guess, and a failed write puts the view back with the error's reason for the notice (brief §5).
 */
export function useSaveProjectSettings(project: string) {
  const bridge = useBridge()
  const client = useQueryClient()
  const key = projectSettingsKey(project)
  return useMutation({
    mutationFn: (change: OnboardingAnswers) => bridge.saveProjectSettings({ project, change }),
    onMutate: async (change) => {
      await client.cancelQueries({ queryKey: key })
      const before = client.getQueryData<ProjectSettingsView>(key)
      if (before) client.setQueryData(key, withChange(before, change))
      return { before }
    },
    onSuccess: (view) => {
      client.setQueryData(key, view)
    },
    onError: (_error, _change, context) => {
      client.setQueryData(key, context?.before)
      void client.invalidateQueries({ queryKey: key })
    }
  })
}
