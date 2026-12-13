import { useQuery } from "@tanstack/react-query"
import type { OnboardingView } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"

/** The query key of a set-up project's onboarding plan; finishing setup invalidates it. */
export const setupKey = (project: string) => ["setup", project] as const

/** The questions onboarding would still ask of a set-up project on this machine (spec #35, ticket #45); rechecked on window focus. */
export function useOpenSetupQuestions(project: string) {
  const bridge = useBridge()
  return useQuery<OnboardingView, Error, readonly string[]>({
    queryKey: setupKey(project),
    queryFn: () => bridge.onboarding({ project, answers: {} }),
    select: (view) => view.questions.filter((q) => q.answer === undefined).map((q) => q.id),
    retry: false
  })
}
