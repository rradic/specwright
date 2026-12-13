import { lineDiff } from "@specwright/core"
import { useQueryClient } from "@tanstack/react-query"
import { type CSSProperties, type ReactNode, useEffect, useState } from "react"
import type { PromptComparison, RuleItem } from "../../shared/bridge"
import { DiffView } from "../artifacts/DiffView"
import { useBridge } from "../bridge/BridgeProvider"
import { invalidateLibrary, ruleDocumentKey, useRuleDocument } from "../data/library"
import { t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { secondaryButton } from "../settings/buttons"
import { colors, radius } from "../theme/tokens"
import { Buttons, Dialog } from "../ui/Dialog"
import { DocumentEditor } from "./DocumentEditor"
import { badge, note } from "./parts"
import { buildState, promptTitle, RulePreview } from "./RulesAndSkills"

type BuildRule = Extract<RuleItem, { group: "build" }>

/** A default build prompt (#74): the engine's text in Preview, and "Customize" to copy it into the project. */
export function DefaultPrompt({ project, rule, onCustomized }: { project: string; rule: BuildRule; onCustomized: () => void }) {
  const bridge = useBridge()
  const client = useQueryClient()
  const [failed, setFailed] = useState<string>()
  const [pending, setPending] = useState(false)
  const customize = async () => {
    setFailed(undefined)
    setPending(true)
    try {
      await bridge.customizePrompt({ project, prompt: rule.prompt })
      await invalidateLibrary(client, project)
      onCustomized()
    } catch (e) {
      setFailed(t("library.prompt.customize.failed", { reason: reasonOf(e) }))
    } finally {
      setPending(false)
    }
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 880 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <button type="button" disabled={pending} onClick={() => void customize()} style={secondaryButton()}>
          {t("library.prompt.customize")}
        </button>
        <span style={note}>{t("library.prompt.customize.explain")}</span>
      </div>
      {failed === undefined ? null : (
        <p role="alert" style={note}>
          {failed}
        </p>
      )}
      <RulePreview project={project} rule={rule} />
    </div>
  )
}

/**
 * A customized build prompt (#74), editable in place like any rule, with "Compare with default"
 * (the current default against the copy) and "Revert to default" after a confirmation. When the
 * default changed since it was customized, a notice says so with Compare.
 */
export function CustomizedPrompt({
  project,
  rule,
  startInEdit,
  onReverted
}: {
  project: string
  rule: BuildRule
  startInEdit: boolean
  onReverted: () => void
}) {
  const bridge = useBridge()
  const read = useRuleDocument(project, rule.scope, rule.path)
  const [comparison, setComparison] = useState<PromptComparison>()
  const [compareFailed, setCompareFailed] = useState<string>()
  const [reverting, setReverting] = useState(false)
  const [open, setOpen] = useState(false)
  const compare = async () => {
    setCompareFailed(undefined)
    setOpen(true)
    try {
      setComparison(await bridge.compareWithDefault({ project, prompt: rule.prompt }))
    } catch (e) {
      setCompareFailed(t("library.prompt.compare.failed", { reason: reasonOf(e) }))
    }
  }
  const hash = read.data?.hash
  // biome-ignore lint/correctness/useExhaustiveDependencies: the open diff is read again when the copy's hash changes.
  useEffect(() => {
    if (!open) return
    bridge.compareWithDefault({ project, prompt: rule.prompt }).then(setComparison, () => undefined)
  }, [hash])
  const header: ReactNode = (
    <>
      <span style={{ ...badge, alignSelf: "flex-start" }}>{buildState(rule)}</span>
      {rule.defaultChanged ? (
        <div role="note" aria-label={t("library.prompt.defaultChanged")} style={notice}>
          <span style={{ fontSize: 12.5, color: colors.text }}>{t("library.prompt.defaultChanged")}</span>
          <button type="button" onClick={() => void compare()} style={secondaryButton()}>
            {t("library.prompt.defaultChanged.compare")}
          </button>
        </div>
      ) : null}
      {compareFailed === undefined ? null : (
        <p role="alert" style={note}>
          {compareFailed}
        </p>
      )}
      {comparison === undefined ? null : (
        <section aria-label={t("library.prompt.compare.title")} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h3 style={{ margin: 0, fontSize: 13 }}>{t("library.prompt.compare.title")}</h3>
          <p style={note}>{t("library.prompt.compare.explain")}</p>
          <DiffView lines={lineDiff(comparison.default, comparison.customized)} label={t("library.prompt.compare.diff")} />
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              setComparison(undefined)
            }}
            style={{ ...secondaryButton(), alignSelf: "flex-start" }}
          >
            {t("library.prompt.compare.close")}
          </button>
        </section>
      )}
    </>
  )
  return (
    <>
      <DocumentEditor
        project={project}
        target={{ tab: "rules", scope: rule.scope, path: rule.path }}
        shownPath={rule.path}
        queryKey={ruleDocumentKey(project, rule.scope, rule.path)}
        read={read}
        startInEdit={startInEdit}
        deletable={false}
        onDeleted={onReverted}
        header={header}
        actions={
          <>
            <button type="button" onClick={() => void compare()} style={secondaryButton()}>
              {t("library.prompt.compare")}
            </button>
            <button type="button" onClick={() => setReverting(true)} style={{ ...secondaryButton(), marginLeft: "auto" }}>
              {t("library.prompt.revert")}
            </button>
          </>
        }
      />
      {reverting ? <RevertDialog project={project} rule={rule} onCancel={() => setReverting(false)} onReverted={onReverted} /> : null}
    </>
  )
}

function RevertDialog({
  project,
  rule,
  onCancel,
  onReverted
}: {
  project: string
  rule: BuildRule
  onCancel: () => void
  onReverted: () => void
}) {
  const bridge = useBridge()
  const client = useQueryClient()
  const [failed, setFailed] = useState<string>()
  const confirm = async () => {
    setFailed(undefined)
    try {
      await bridge.revertPrompt({ project, prompt: rule.prompt })
      await invalidateLibrary(client, project)
      onReverted()
    } catch (e) {
      setFailed(t("library.prompt.revert.failed", { reason: reasonOf(e) }))
    }
  }
  return (
    <Dialog title={t("library.prompt.revert.title", { prompt: promptTitle(rule.prompt) })} onCancel={onCancel}>
      <p style={note}>{t("library.prompt.revert.body", { path: rule.path })}</p>
      {failed === undefined ? null : (
        <p role="alert" style={note}>
          {failed}
        </p>
      )}
      <Buttons>
        {/* biome-ignore lint/a11y/noAutofocus: the confirmation's safe choice takes the focus. */}
        <button type="button" autoFocus onClick={onCancel} style={secondaryButton()}>
          {t("library.prompt.revert.cancel")}
        </button>
        <button type="button" onClick={() => void confirm()} style={secondaryButton()}>
          {t("library.prompt.revert.confirm")}
        </button>
      </Buttons>
    </Dialog>
  )
}

const notice: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  padding: "8px 10px",
  border: `1px solid ${colors.border}`,
  borderRadius: radius.control
}
