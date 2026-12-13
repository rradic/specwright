import type { Bridge } from "../shared/bridge"
import { BridgeProvider } from "./bridge/BridgeProvider"
import { ProjectPicker } from "./projects/ProjectPicker"
import { registeredScreens } from "./screens/registry"
import { Shell } from "./shell/Shell"
import { Welcome } from "./welcome/Welcome"

/** A project window shows the shell for `project`; a window without one shows Welcome. */
export function App({ bridge, project }: { bridge: Bridge; project?: string | undefined }) {
  return (
    <BridgeProvider bridge={bridge}>
      {project === undefined ? (
        <Welcome />
      ) : (
        <Shell screens={registeredScreens} slots={{ projectPicker: <ProjectPicker project={project} /> }} />
      )}
    </BridgeProvider>
  )
}
