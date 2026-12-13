import { useQueryClient } from "@tanstack/react-query"
import { useBridge } from "../bridge/BridgeProvider"
import { chatModelKey, useChatModel } from "../data/chat"
import { useProject } from "../data/ProjectData"
import { t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { changeTabs } from "../shell/changeTabs"
import { useComposerInbox, type WaitingChip } from "./composerInbox"

/**
 * Starts a session in the project on the agent picker's model (#59) and opens its tab, `draft`
 * typed in its composer but not sent (a skill from the command palette, #84) and `chips` waiting
 * in it (an ADR from the Library, #73); resolves with a
 * notice saying why when the session or its tab could not be made.
 */
export function useNewSession(): (draft?: string, chips?: readonly WaitingChip[]) => Promise<string | undefined> {
  const bridge = useBridge()
  const project = useProject()
  const client = useQueryClient()
  // Loaded with the window, so the picker's choice is known before the first ⌘N.
  useChatModel()
  return async (draft, chips = []) => {
    // Read when called, not when rendered: a choice made just before is already in the cache.
    const model = client.getQueryData<string>(chatModelKey)
    try {
      const session = await bridge.chatCreate(model === undefined ? { project } : { project, model })
      const inbox = useComposerInbox.getState()
      for (const { chip, label } of chips) inbox.attach(session.id, chip, label)
      if (draft !== undefined) inbox.putDraft(session.id, draft)
      const failure = await changeTabs(bridge, project, (ui) => ui.openTab({ kind: "session", ref: session.id }))
      return failure === undefined ? undefined : t("shell.tabs.notSaved", { reason: reasonOf(failure) })
    } catch (e) {
      return t("chat.notCreated", { reason: reasonOf(e) })
    }
  }
}
