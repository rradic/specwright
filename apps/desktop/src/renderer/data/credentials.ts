import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"
import type { CredentialKind, CredentialSummary } from "../../shared/bridge"
import { expectedClaudeSummary } from "../../shared/claude-label"
import { useBridge } from "../bridge/BridgeProvider"

/** The query key of the user's credentials: global, not per project. */
export const credentialsKey = ["credentials"] as const

/** The user's stored credentials, by what may be shown of them; read again when main says they changed (a 401, another window). */
export function useCredentials() {
  const bridge = useBridge()
  const client = useQueryClient()
  useEffect(() => bridge.on("credentialsChanged", () => void client.invalidateQueries({ queryKey: credentialsKey })), [bridge, client])
  return useQuery({ queryKey: credentialsKey, queryFn: () => bridge.credentials() })
}

/** The connected GitHub account, if any: its login, avatar, and whether it needs reconnecting. */
export function useGitHubAccount(): CredentialSummary | undefined {
  return useCredentials().data?.find((c) => c.kind === "github")
}

/**
 * Saves a pasted Claude credential: the row shows its expected kind and last four at once and is
 * put back if main refuses or fails (brief §5); the engine's own summary replaces the guess.
 */
export function useSaveClaudeCredential() {
  const bridge = useBridge()
  const client = useQueryClient()
  const put = (summary: CredentialSummary | undefined, before: readonly CredentialSummary[] | undefined) =>
    client.setQueryData<readonly CredentialSummary[]>(credentialsKey, (list = before ?? []) => [
      ...list.filter((c) => c.kind !== "claude"),
      ...(summary ? [summary] : [])
    ])
  return useMutation({
    mutationFn: (pasted: string) => bridge.saveClaudeCredential(pasted),
    onMutate: async (pasted) => {
      await client.cancelQueries({ queryKey: credentialsKey })
      const before = client.getQueryData<readonly CredentialSummary[]>(credentialsKey)
      put(expectedClaudeSummary(pasted), before)
      return { before }
    },
    onSuccess: (result, _pasted, context) => {
      if (result.ok) put(result.summary, context?.before)
      else client.setQueryData(credentialsKey, context?.before)
    },
    onError: (_error, _pasted, context) => {
      client.setQueryData(credentialsKey, context?.before)
    },
    onSettled: () => client.invalidateQueries({ queryKey: credentialsKey })
  })
}

/** Removes a credential at once; if main fails to, puts it back and the error carries the reason (brief §5). */
export function useRemoveCredential() {
  const bridge = useBridge()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (kind: CredentialKind) => bridge.removeCredential(kind),
    onMutate: async (kind) => {
      await client.cancelQueries({ queryKey: credentialsKey })
      const before = client.getQueryData<readonly CredentialSummary[]>(credentialsKey)
      client.setQueryData<readonly CredentialSummary[]>(credentialsKey, (list = []) => list.filter((c) => c.kind !== kind))
      return { before }
    },
    onError: (_error, _kind, context) => {
      client.setQueryData(credentialsKey, context?.before)
    },
    onSettled: () => client.invalidateQueries({ queryKey: credentialsKey })
  })
}
