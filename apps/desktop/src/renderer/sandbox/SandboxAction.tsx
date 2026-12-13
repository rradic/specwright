import { useEffect, useState } from "react"
import type { OnboardingAnswers, SandboxStatus } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { t } from "../i18n/t"
import { secondaryButton } from "../settings/buttons"
import { colors } from "../theme/tokens"
import { ImageBuildPane } from "./ImageBuildPane"
import { runtimeName, sandboxText } from "./runtime"
import { useImageBuild } from "./useImageBuild"

/** Milliseconds between checks while the user installs or starts the runtime outside the app. */
const RECHECK_MS = 3000

/** What the user is doing outside the app since they clicked: installing the runtime, or waiting for it to start. */
type Waiting = "install" | "start"

/**
 * The sandbox's state with its one action (spec #35, ticket #44): "Download" when the runtime is
 * missing, "Start Docker" when it is stopped, "Build image" when the image for the current
 * Dockerfile is missing, "Rebuild image" when only an earlier one exists. After Download or Start
 * it checks again (`onChanged`) every few seconds until the state moves; a build's output shows in
 * the pane below.
 */
export function SandboxAction({
  project,
  answers,
  status,
  onChanged
}: {
  project: string
  answers: OnboardingAnswers
  status: SandboxStatus
  onChanged: () => void
}) {
  const bridge = useBridge()
  const image = useImageBuild(project, answers, onChanged)
  const [waiting, setWaiting] = useState<Waiting>()
  const [failed, setFailed] = useState<string>()
  const runtime = runtimeName(status.runtime)

  // A state that moved ends the wait.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a change of state ends it.
  useEffect(() => setWaiting(undefined), [status.state])

  useEffect(() => {
    if (waiting === undefined) return
    const timer = setInterval(onChanged, RECHECK_MS)
    return () => clearInterval(timer)
  }, [waiting, onChanged])

  const act = async (call: () => Promise<undefined>, wait: Waiting) => {
    setFailed(undefined)
    try {
      await call()
      setWaiting(wait)
      onChanged()
    } catch (e) {
      setFailed(t("sandbox.action.failed", { reason: (e as Error).message }))
    }
  }

  let action: { label: string; run: () => void } | undefined
  if (status.state === "notInstalled") {
    action = { label: t("sandbox.action.download"), run: () => void act(() => bridge.openSandboxDownload(status.runtime), "install") }
  } else if (status.state === "notRunning") {
    action = { label: t("sandbox.action.start", { runtime }), run: () => void act(() => bridge.startSandbox(status.runtime), "start") }
  } else if (status.image.state !== "built") {
    const label = t(status.image.state === "stale" ? "sandbox.action.rebuild" : "sandbox.action.build")
    action = { label, run: () => void image.build() }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <span role="status" style={{ fontSize: 13 }}>
        {sandboxText(status)}
      </span>
      {action ? (
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button type="button" disabled={image.building} onClick={action.run} style={secondaryButton(image.building)}>
            {action.label}
          </button>
          {waiting ? (
            <span style={{ fontSize: 12, color: colors.textMuted }}>
              {t(waiting === "install" ? "sandbox.waiting.install" : "sandbox.waiting.start", { runtime })}
            </span>
          ) : null}
          {image.building ? <span style={{ fontSize: 12, color: colors.textMuted }}>{t("sandbox.building")}</span> : null}
        </div>
      ) : null}
      {image.started ? <ImageBuildPane /> : null}
      {failed || image.failed ? (
        <p role="alert" style={{ margin: 0, fontSize: 12 }}>
          {failed ?? image.failed}
        </p>
      ) : null}
    </div>
  )
}
