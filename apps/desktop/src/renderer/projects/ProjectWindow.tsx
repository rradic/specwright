import { useEffect, useState } from "react"
import { useBridge } from "../bridge/BridgeProvider"
import { Onboarding } from "../onboarding/Onboarding"
import type { ScreenDefinition } from "../screens/registry"
import { AgentPicker } from "../shell/AgentPicker"
import { Shell } from "../shell/Shell"
import { ProjectPicker } from "./ProjectPicker"

/**
 * A project's window: onboarding while the folder has no `.specwright/project.yaml`, else the
 * registered screens (Overview first, once registered).
 */
export function ProjectWindow({ project, screens }: { project: string; screens: readonly ScreenDefinition[] }) {
  const bridge = useBridge()
  const [setUp, setSetUp] = useState<boolean>()

  useEffect(() => {
    let live = true
    void bridge.projectInfo(project).then((summary) => {
      if (live) setSetUp(summary.source !== "unset")
    })
    return () => {
      live = false
    }
  }, [bridge, project])

  if (setUp === undefined) return null
  const agentPicker = <AgentPicker />
  const slots = { projectPicker: <ProjectPicker project={project} />, agentPicker }
  return (
    <Shell
      // A new key once set up remounts the picker, so it reads the new source.
      key={setUp ? "project" : "onboarding"}
      screens={screens}
      slots={slots}
      settingsProject={setUp ? project : undefined}
      content={setUp ? undefined : <Onboarding project={project} onCreated={() => setSetUp(true)} />}
    />
  )
}
