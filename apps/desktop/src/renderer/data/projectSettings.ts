import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { OnboardingAnswers, ProjectSettingsView, SettingsRefusal, SettingsResult } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { overviewKey } from "./overview"

/** The query key of a project's Settings → Project. */
export const projectSettingsKey = (project: string) => ["projectSettings", project] as const

/** The engine refused to read or save the config; `refusal` is what the renderer words from its locale file. */
export class SettingsRefused extends Error {
  constructor(readonly refusal: SettingsRefusal) {
    super(refusal)
    this.name = "SettingsRefused"
  }
}

function viewOf(result: SettingsResult): ProjectSettingsView {
  if (!result.ok) throw new SettingsRefused(result.refusal)
  return result.view
}

/** The project's config as Settings → Project edits it: onboarding's questions and the values it settled. */
export function useProjectSettings(project: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: projectSettingsKey(project), queryFn: () => bridge.projectSettings(project).then(viewOf) })
}

/**
 * The view as it will read once `change` is saved, shown before the write finishes. It mirrors how
 * the engine's `settingsView` (setup/apply.ts) merges answers into the questions and the settled
 * values; the engine's saved view replaces it, so a drift only shows until then.
 */
function withChange(view: ProjectSettingsView, change: OnboardingAnswers): ProjectSettingsView {
  const { maxParallel, readyBy, models, ...answers } = change
  return {
    ...view,
    questions: view.questions.map((q) => {
      const answer =
        q.id === "claude" || q.id === "github" || q.id === "sandbox" || q.id === "git" || q.id === "identity" ? undefined : answers[q.id]
      return answer === undefined ? q : { ...q, answer }
    }),
    settled: {
      maxParallel: maxParallel ?? view.settled.maxParallel,
      readyBy: readyBy ?? view.settled.readyBy,
      models: { ...view.settled.models, ...models }
    }
  }
}

const SAVE = ["saveProjectSettings"] as const

/**
 * Saves a change to `project.yaml`: the screen shows it at once, the engine's saved view replaces
 * the guess, and a refused or failed write puts the view back with the refusal for the notice
 * (brief §5). Saves run one after another (a scope), and only the last to settle writes the cache,
 * so an earlier failure never wipes a later change's guess. A saved change also makes the project's
 * Overview read again: its engine restarted on the new config.
 */
export function useSaveProjectSettings(project: string) {
  const bridge = useBridge()
  const client = useQueryClient()
  const key = projectSettingsKey(project)
  const lastToSettle = () => client.isMutating({ mutationKey: [...SAVE, project] }) <= 1
  return useMutation({
    mutationKey: [...SAVE, project],
    scope: { id: `${SAVE[0]}:${project}` },
    mutationFn: (change: OnboardingAnswers) => bridge.saveProjectSettings({ project, change }).then(viewOf),
    onMutate: async (change) => {
      await client.cancelQueries({ queryKey: key })
      const before = client.getQueryData<ProjectSettingsView>(key)
      if (before) client.setQueryData(key, withChange(before, change))
      return { before }
    },
    onSuccess: (view) => {
      if (lastToSettle()) client.setQueryData(key, view)
      void client.invalidateQueries({ queryKey: overviewKey(project) })
    },
    onError: (_error, _change, context) => {
      if (!lastToSettle()) return
      client.setQueryData(key, context?.before)
      void client.invalidateQueries({ queryKey: key })
    }
  })
}
