import { useQueryClient } from "@tanstack/react-query"
import { useBridge } from "../bridge/BridgeProvider"
import { chatModelKey, useChatModel } from "../data/chat"
import { useProject } from "../data/ProjectData"
import { t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { changeTabs } from "../shell/changeTabs"
import { useComposerInbox } from "./composerInbox"

/**
 * Starts a session in the project on the agent picker's model (#59) and opens its tab, `draft`
 * typed in its composer but not sent (a skill from the command palette, #84); resolves with a
 * notice saying why when the session or its tab could not be made.
 */
export function useNewSession(): (draft?: string) => Promise<string | undefined> {
  const bridge = useBridge()
  const project = useProject()
  const client = useQueryClient()
  // Loaded with the window, so the picker's choice is known before the first ⌘N.
  useChatModel()
  return async (draft) => {
    // Read when called, not when rendered: a choice made just before is already in the cache.
    const model = client.getQueryData<string>(chatModelKey)
    try {
      const session = await bridge.chatCreate(model === undefined ? { project } : { project, model })
      if (draft !== undefined) useComposerInbox.getState().putDraft(session.id, draft)
      const failure = await changeTabs(bridge, project, (ui) => ui.openTab({ kind: "session", ref: session.id }))
      return failure === undefined ? undefined : t("shell.tabs.notSaved", { reason: reasonOf(failure) })
    } catch (e) {
      return t("chat.notCreated", { reason: reasonOf(e) })
    }
  }
}
