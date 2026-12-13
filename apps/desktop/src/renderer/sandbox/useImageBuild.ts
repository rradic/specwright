import { useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import type { OnboardingAnswers } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { sandboxKey } from "../data/sandbox"
import { t } from "../i18n/t"

/**
 * "Build image": builds the project's image, its output going to `ImageBuildPane`; a built image
 * makes every reader of the sandbox status check again, and `onBuilt` lets the caller re-read its own.
 */
export function useImageBuild(project: string, answers: OnboardingAnswers, onBuilt: () => void) {
  const bridge = useBridge()
  const client = useQueryClient()
  // Once started, the pane stays, so the output (and a failure's reason) stays readable.
  const [started, setStarted] = useState(false)
  const [building, setBuilding] = useState(false)
  const [failed, setFailed] = useState<string>()

  const build = async () => {
    setStarted(true)
    setBuilding(true)
    setFailed(undefined)
    try {
      const result = await bridge.buildImage({ project, answers })
      if (result.ok) {
        await client.invalidateQueries({ queryKey: sandboxKey(project) })
        onBuilt()
      } else {
        setFailed(t("sandbox.build.failed", { reason: result.reason }))
      }
    } catch (e) {
      setFailed(t("sandbox.build.failed", { reason: (e as Error).message }))
    } finally {
      setBuilding(false)
    }
  }

  return { started, building, failed, build }
}
