import { useQueryClient } from "@tanstack/react-query"
import { type ReactNode, useEffect, useState } from "react"
import { useBridge } from "../bridge/BridgeProvider"
import { NewSessionShortcut } from "../chat/NewSessionShortcut"
import { setupKey } from "../data/setup"
import { RunToasts } from "../notifications/RunToasts"
import { Onboarding } from "../onboarding/Onboarding"
import type { ScreenDefinition } from "../screens/registry"
import { AgentPicker } from "../shell/AgentPicker"
import { GitHubAvatar } from "../shell/GitHubAvatar"
import { ImageBanner } from "../shell/ImageBanner"
import { ReconnectBanner } from "../shell/ReconnectBanner"
import { SetupBanner } from "../shell/SetupBanner"
import { Shell } from "../shell/Shell"
import { TabLane, WindowTabs } from "../shell/Tabs"
import { ProjectPicker } from "./ProjectPicker"

/**
 * A project's window: onboarding while the folder has no `.specwright/project.yaml`, else the
 * registered screens (Overview first, once registered), with "Setup incomplete" while this machine
 * lacks what the config needs; it opens onboarding with only those questions.
 */
export function ProjectWindow({ project, screens }: { project: string; screens: readonly ScreenDefinition[] }) {
  const bridge = useBridge()
  const client = useQueryClient()
  const [setUp, setSetUp] = useState<boolean>()
  const [finishing, setFinishing] = useState(false)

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
  const avatar = <GitHubAvatar />
  const tabs = <WindowTabs project={project} setUp={setUp} />
  const lane = <TabLane project={project} />
  const slots = { projectPicker: <ProjectPicker project={project} />, tabs, agentPicker, avatar, statusStart: lane }
  let content: ReactNode
  if (!setUp) {
    content = <Onboarding project={project} onCreated={() => setSetUp(true)} />
  } else if (finishing) {
    content = (
      <Onboarding
        project={project}
        finishing
        onCancel={() => setFinishing(false)}
        onCreated={() => {
          setFinishing(false)
          void client.invalidateQueries({ queryKey: setupKey(project) })
        }}
      />
    )
  }
  return (
    <Shell
      // A new key once set up remounts the picker, so it reads the new source.
      key={setUp ? "project" : "onboarding"}
      screens={screens}
      slots={slots}
      settingsProject={setUp ? project : undefined}
      banners={
        <>
          <ReconnectBanner />
          {setUp ? <NewSessionShortcut /> : null}
          {setUp && !finishing ? <SetupBanner project={project} onFinish={() => setFinishing(true)} /> : null}
          {setUp ? <ImageBanner project={project} /> : null}
          {setUp ? <RunToasts project={project} /> : null}
        </>
      }
      content={content}
    />
  )
}
