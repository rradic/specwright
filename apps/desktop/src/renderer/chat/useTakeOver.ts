import { useBridge } from "../bridge/BridgeProvider"
import { useProject } from "../data/ProjectData"
import { t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { changeTabs } from "../shell/changeTabs"

/**
 * "Take over in chat" (#64): the engine stops the worker into a take-over worktree, the chat starts
 * a session there with the take-over's context, and its tab opens. Resolves with a notice saying
 * why when one of those failed.
 */
export function useTakeOver(): (spec: number, run: string, ticket: number) => Promise<string | undefined> {
  const bridge = useBridge()
  const project = useProject()
  return async (spec, run, ticket) => {
    try {
      const taken = await bridge.takeOver({ project, spec, run, ticket })
      const session = await bridge.chatStartTakeOver({
        project,
        ticket,
        spec,
        label: t("chat.takeOver.context", { ticket }),
        context: taken.context,
        text: t("chat.takeOver.first", { ticket })
      })
      const failure = await changeTabs(bridge, project, (ui) => ui.openTab({ kind: "session", ref: session.id }))
      return failure === undefined ? undefined : t("shell.tabs.notSaved", { reason: reasonOf(failure) })
    } catch (e) {
      return t("build.takeOver.failed", { reason: reasonOf(e) })
    }
  }
}
