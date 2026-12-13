import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import type { ConnectGitHubResult, DeviceCode, GitHubRefusal } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { credentialsKey } from "../data/credentials"
import { t } from "../i18n/t"
import { colors, fonts, radius } from "../theme/tokens"
import { secondaryButton } from "./buttons"
import { refusalKey } from "./ClaudeCredentialField"

/** Why GitHub was not connected, in words. */
export function githubRefusalText(refusal: GitHubRefusal): string {
  switch (refusal.kind) {
    case "expired":
      return t("github.refusal.expired")
    case "denied":
      return t("github.refusal.denied")
    case "noGh":
      return t("github.refusal.noGh")
    case "ghNotLoggedIn":
      return t("github.refusal.ghNotLoggedIn")
    case "missingScope":
      return t("github.refusal.missingScope", {
        scopes: refusal.scopes.length > 0 ? refusal.scopes.join(", ") : t("github.refusal.noScopes")
      })
    case "unauthorized":
      return t("github.refusal.unauthorized")
    case "keychain":
      return t(refusalKey.keychain)
    case "failed":
      return t("github.refusal.failed", { reason: refusal.reason })
  }
}

type Method = "deviceFlow" | "gh"

type Step =
  | { readonly step: "idle" }
  | { readonly step: "requesting" }
  | { readonly step: "waiting"; readonly code: DeviceCode }
  | { readonly step: "importing" }
  | { readonly step: "refused"; readonly method: Method; readonly refusal: GitHubRefusal }

/** Whether `gh` is installed, asked once per window. */
function useGhAvailable(known: boolean | undefined) {
  const bridge = useBridge()
  return useQuery({
    queryKey: ["githubGhAvailable"],
    queryFn: () => bridge.githubGhAvailable(),
    staleTime: Number.POSITIVE_INFINITY,
    enabled: known === undefined
  })
}

/**
 * Connects the GitHub account without a terminal (ADR 0003), in onboarding and in Settings →
 * Accounts: the device flow's code shown large with "Copy code & open github.com" and a waiting
 * state, or "Use existing gh login" when `gh` is installed. A refusal shows its reason and "Try again".
 */
export function GitHubConnect({ onConnected, ghAvailable }: { onConnected?: () => void; ghAvailable?: boolean }) {
  const bridge = useBridge()
  const client = useQueryClient()
  const gh = useGhAvailable(ghAvailable)
  const hasGh = ghAvailable ?? gh.data === true
  const [state, setState] = useState<Step>({ step: "idle" })
  // Each attempt's number: the answer of one cancelled or replaced is ignored.
  const attempt = useRef(0)

  // Whether this component started a device flow: main holds one pending flow for the whole app, so only the starter cancels it.
  const startedFlow = useRef(false)

  // A flow this started and left waiting stops polling when this unmounts.
  useEffect(
    () => () => {
      attempt.current++
      if (startedFlow.current) bridge.githubDeviceCancel().catch(() => {})
    },
    [bridge]
  )

  const settle = (mine: number, method: Method, result: ConnectGitHubResult) => {
    if (mine !== attempt.current) return
    if (result.ok) {
      setState({ step: "idle" })
      void client.invalidateQueries({ queryKey: credentialsKey })
      onConnected?.()
    } else {
      setState({ step: "refused", method, refusal: result.refusal })
    }
  }
  const failed = (mine: number, method: Method, e: unknown) =>
    settle(mine, method, { ok: false, refusal: { kind: "failed", reason: (e as Error).message } })

  const deviceFlow = async () => {
    const mine = ++attempt.current
    setState({ step: "requesting" })
    startedFlow.current = true
    try {
      const requested = await bridge.githubDeviceCode()
      if (mine !== attempt.current) return
      if (!requested.ok) return settle(mine, "deviceFlow", requested)
      setState({ step: "waiting", code: requested.code })
      settle(mine, "deviceFlow", await bridge.githubDeviceWait())
    } catch (e) {
      failed(mine, "deviceFlow", e)
    }
  }

  const importGh = async () => {
    const mine = ++attempt.current
    setState({ step: "importing" })
    try {
      settle(mine, "gh", await bridge.githubImportGh())
    } catch (e) {
      failed(mine, "gh", e)
    }
  }

  const cancel = () => {
    attempt.current++
    startedFlow.current = false
    setState({ step: "idle" })
    bridge.githubDeviceCancel().catch(() => {})
  }

  if (state.step === "requesting" || state.step === "importing") {
    return (
      <p role="status" style={{ margin: 0, fontSize: 13, color: colors.textMuted }}>
        {t(state.step === "requesting" ? "github.connect.requesting" : "github.connect.importing")}
      </p>
    )
  }

  if (state.step === "waiting") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <span style={{ fontSize: 12, color: colors.textMuted }}>{t("github.connect.codeLead")}</span>
        <output
          aria-label={t("github.connect.codeLabel")}
          style={{
            alignSelf: "flex-start",
            padding: "10px 16px",
            borderRadius: radius.item,
            background: colors.raised,
            fontFamily: fonts.mono,
            fontSize: 28,
            fontWeight: 600,
            letterSpacing: "0.12em"
          }}
        >
          {state.code.userCode}
        </output>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button type="button" onClick={() => bridge.githubDeviceOpen().catch(() => {})} style={secondaryButton()}>
            {t("github.connect.open")}
          </button>
          <button type="button" onClick={cancel} style={secondaryButton()}>
            {t("github.connect.cancel")}
          </button>
        </div>
        <p role="status" style={{ margin: 0, fontSize: 12, color: colors.textMuted }}>
          {t("github.connect.waiting")}
        </p>
      </div>
    )
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {state.step === "refused" ? (
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <p role="alert" style={{ margin: 0, fontSize: 12, flex: 1 }}>
            {t("github.connect.refused", { reason: githubRefusalText(state.refusal) })}
          </p>
          <button type="button" onClick={() => void (state.method === "gh" ? importGh() : deviceFlow())} style={secondaryButton()}>
            {t("github.connect.tryAgain")}
          </button>
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" onClick={() => void deviceFlow()} style={secondaryButton()}>
          {t("github.connect.deviceFlow")}
        </button>
        {hasGh ? (
          <button type="button" onClick={() => void importGh()} style={secondaryButton()}>
            {t("github.connect.gh")}
          </button>
        ) : null}
      </div>
    </div>
  )
}
