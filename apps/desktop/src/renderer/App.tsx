import { QueryClient } from "@tanstack/react-query"
import { useState } from "react"
import type { Bridge } from "../shared/bridge"
import { BridgeProvider } from "./bridge/BridgeProvider"
import { ProjectData } from "./data/ProjectData"
import { ProjectWindow } from "./projects/ProjectWindow"
import { registeredScreens } from "./screens/registry"
import { Welcome } from "./welcome/Welcome"

/**
 * A project window shows the shell for `project` over its data layer (onboarding until it is set
 * up); a window without one shows Welcome.
 */
export function App({ bridge, project }: { bridge: Bridge; project?: string | undefined }) {
  // One query cache per window: a window shows one project.
  const [client] = useState(() => new QueryClient())
  return (
    <BridgeProvider bridge={bridge}>
      {project === undefined ? (
        <Welcome />
      ) : (
        <ProjectData project={project} client={client}>
          <ProjectWindow project={project} screens={registeredScreens} />
        </ProjectData>
      )}
    </BridgeProvider>
  )
}
