import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { CredentialKind, CredentialSummary } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"

/** The query key of the user's credentials: global, not per project. */
export const credentialsKey = ["credentials"] as const

/** The user's stored credentials, by what may be shown of them. */
export function useCredentials() {
  const bridge = useBridge()
  return useQuery({ queryKey: credentialsKey, queryFn: () => bridge.credentials() })
}

/** Puts a just-saved credential in place of the one of its kind. */
export function useCredentialSaved() {
  const client = useQueryClient()
  return (saved: CredentialSummary) =>
    client.setQueryData<readonly CredentialSummary[]>(credentialsKey, (list = []) => [...list.filter((c) => c.kind !== saved.kind), saved])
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
