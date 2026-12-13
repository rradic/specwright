import type { Bridge } from "../shared/bridge"
import { BridgeProvider } from "./bridge/BridgeProvider"
import { ProjectWindow } from "./projects/ProjectWindow"
import { registeredScreens } from "./screens/registry"
import { Welcome } from "./welcome/Welcome"

/** A project window shows the shell for `project` (onboarding until it is set up); a window without one shows Welcome. */
export function App({ bridge, project }: { bridge: Bridge; project?: string | undefined }) {
  return (
    <BridgeProvider bridge={bridge}>
      {project === undefined ? <Welcome /> : <ProjectWindow project={project} screens={registeredScreens} />}
    </BridgeProvider>
  )
}
