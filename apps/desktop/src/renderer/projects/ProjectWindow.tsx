import { useQueryClient } from "@tanstack/react-query"
import { type ReactNode, useEffect, useState } from "react"
import { useBridge } from "../bridge/BridgeProvider"
import { MoveSession } from "../chat/MoveSession"
import { NewSessionShortcut } from "../chat/NewSessionShortcut"
import { setupKey } from "../data/setup"
import { RunToasts } from "../notifications/RunToasts"
import { Onboarding } from "../onboarding/Onboarding"
import { CommandPalette } from "../palette/CommandPalette"
import type { ScreenDefinition } from "../screens/registry"
import { OpenSessionRequests } from "../sessions/OpenSessionRequests"
import { AgentPicker } from "../shell/AgentPicker"
import { changeTabs } from "../shell/changeTabs"
import { GitHubAvatar } from "../shell/GitHubAvatar"
import { ImageBanner } from "../shell/ImageBanner"
import { ReconnectBanner } from "../shell/ReconnectBanner"
import { SetupBanner } from "../shell/SetupBanner"
import { Shell } from "../shell/Shell"
import { TabLane, WindowTabs } from "../shell/Tabs"
import { useUiStore } from "../ui/store"
import { ProjectPicker } from "./ProjectPicker"

/**
 * A project's window: onboarding while the folder has no `.specwright/project.yaml`, else the
 * registered screens (Overview first, once registered), with "Setup incomplete" while this machine
 * lacks what the config needs; it opens onboarding with only those questions. A session without a
 * project waiting to move here (#63) is moved once the project is set up.
 */
export function ProjectWindow({ project, screens }: { project: string; screens: readonly ScreenDefinition[] }) {
  const bridge = useBridge()
  const client = useQueryClient()
  const [setUp, setSetUp] = useState<boolean>()
  const [finishing, setFinishing] = useState(false)
  // A session without a project waiting to move here once the project is set up (#63).
  const [moving, setMoving] = useState<string>()

  useEffect(() => {
    let live = true
    void bridge.projectInfo(project).then((summary) => {
      if (live) setSetUp(summary.source !== "unset")
    })
    return () => {
      live = false
    }
  }, [bridge, project])

  useEffect(() => {
    if (!setUp) return
    let live = true
    const check = () => {
      bridge.chatPendingMove(project).then(
        (session) => {
          if (live && session !== null) setMoving(session)
        },
        // No move known: the project's screens show as usual.
        () => {}
      )
    }
    check()
    // An open window is only focused when the folder is picked again: look again then.
    window.addEventListener("focus", check)
    return () => {
      live = false
      window.removeEventListener("focus", check)
    }
  }, [bridge, project, setUp])

  if (setUp === undefined) return null
  const agentPicker = <AgentPicker />
  const avatar = <GitHubAvatar />
  const tabs = <WindowTabs project={project} setUp={setUp} />
  const lane = <TabLane project={project} />
  // The palette's commands need a set-up project's tracker and tabs (#84).
  const commands = setUp ? <CommandPalette screens={screens} /> : undefined
  const slots = { projectPicker: <ProjectPicker project={project} />, tabs, commands, agentPicker, avatar, statusStart: lane }
  let content: ReactNode
  if (!setUp) {
    content = <Onboarding project={project} onCreated={() => setSetUp(true)} />
  } else if (moving !== undefined) {
    content = (
      <MoveSession
        project={project}
        session={moving}
        onLater={() => setMoving(undefined)}
        onMoved={(session) => {
          setMoving(undefined)
          void changeTabs(bridge, project, (ui) => {
            ui.openTab({ kind: "session", ref: session })
            useUiStore.getState().setActiveScreen("chat")
          })
        }}
      />
    )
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
          {setUp ? <OpenSessionRequests project={project} /> : null}
        </>
      }
      content={content}
    />
  )
}
