import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useRef, useState } from "react"
import { BuildDialog } from "../build/BuildDialog"
import { t } from "../i18n/t"
import type { ScreenDefinition } from "../screens/registry"
import { colors, fonts, radius, target } from "../theme/tokens"
import { type Command, commandGroups, groupLabel, rankCommands } from "./commands"
import { usePaletteCommands } from "./usePaletteCommands"

/** ⌘ with `key`, no other modifier but ⇧ when `shift`. */
const isChord = (e: KeyboardEvent, key: string, shift = false) =>
  e.metaKey && !e.ctrlKey && !e.altKey && e.shiftKey === shift && e.key.toLowerCase() === key

/**
 * The command palette (spec #70, ticket #84): the top bar's Commands and ⌘P open it over any
 * screen of a set-up project's window. It also binds the fixed shortcuts its commands show (⌘⇧B,
 * ⌘1–⌘8, ⌘,), and shows why a command it ran failed.
 */
export function CommandPalette({ screens }: { screens: readonly ScreenDefinition[] }) {
  const [open, setOpen] = useState(false)
  const [building, setBuilding] = useState<number>()
  const [notice, setNotice] = useState<string>()
  const { commands, activeSpec } = usePaletteCommands(screens, { build: setBuilding, notify: setNotice })
  const latest = useRef({ commands, open })
  latest.current = { commands, open }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isChord(e, "p")) {
        e.preventDefault()
        setOpen((o) => !o)
        return
      }
      if (latest.current.open) return
      const bound = latest.current.commands.find((c) => c.chord && isChord(e, c.chord.key, c.chord.shift))
      if (bound === undefined) return
      e.preventDefault()
      const check = bound.check()
      if (check.ok) bound.run(false)
      else setNotice(check.reason)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  return (
    <>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} style={commandsButton}>
        <span>{t("palette.open")}</span>
        <kbd style={kbd}>{t("palette.shortcut.palette")}</kbd>
      </button>
      {notice ? (
        <span role="alert" style={{ fontSize: 12, color: colors.textMuted, maxWidth: 320 }}>
          {notice}
        </span>
      ) : null}
      {open ? (
        <Palette
          commands={commands}
          activeSpec={activeSpec}
          onClose={() => setOpen(false)}
          onRun={(command, newTab) => {
            setOpen(false)
            command.run(newTab)
          }}
        />
      ) : null}
      {building === undefined ? null : <BuildDialog spec={building} onClose={() => setBuilding(undefined)} />}
    </>
  )
}

function Palette({
  commands,
  activeSpec,
  onClose,
  onRun
}: {
  commands: readonly Command[]
  activeSpec: number | undefined
  onClose: () => void
  onRun: (command: Command, newTab: boolean) => void
}) {
  const [query, setQuery] = useState("")
  const [highlight, setHighlight] = useState(0)
  const listId = useId()
  const optionId = (i: number) => `${listId}-${i}`
  const shown = rankCommands(commands, query, activeSpec)
  const current = Math.min(highlight, shown.length - 1)
  const chosen = shown[current]

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault()
      onClose()
    } else if (e.key === "ArrowDown") {
      e.preventDefault()
      setHighlight(Math.min(current + 1, shown.length - 1))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setHighlight(Math.max(current - 1, 0))
    } else if (e.key === "Enter") {
      e.preventDefault()
      if (chosen?.check().ok) onRun(chosen, e.metaKey && chosen.opens === true)
    }
  }

  let index = -1
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the backdrop's click dismisses the palette; Esc does the same from the keyboard
    <div role="presentation" onClick={onClose} style={backdrop}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("palette.label")}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        style={panel}
      >
        <input
          // biome-ignore lint/a11y/noAutofocus: the palette opens to type in
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={chosen ? optionId(current) : undefined}
          aria-label={t("palette.search")}
          placeholder={t("palette.search")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setHighlight(0)
          }}
          style={search}
        />
        <div id={listId} role="listbox" aria-label={t("palette.label")} style={{ overflow: "auto", maxHeight: 420, padding: 4 }}>
          {shown.length === 0 ? <p style={note}>{t("palette.empty")}</p> : null}
          {commandGroups.map((group) => {
            const inGroup = shown.filter((c) => c.group === group)
            if (inGroup.length === 0) return null
            return (
              // biome-ignore lint/a11y/useSemanticElements: a listbox's group of options, not a form section; a fieldset would bring a legend's layout
              <div key={group} role="group" aria-label={t(groupLabel[group])}>
                <div aria-hidden="true" style={heading}>
                  {t(groupLabel[group])}
                </div>
                {inGroup.map((command) => {
                  index++
                  const at = index
                  return (
                    <Option
                      key={command.id}
                      id={optionId(at)}
                      command={command}
                      selected={at === current}
                      onHover={() => setHighlight(at)}
                      onRun={(newTab) => onRun(command, newTab && command.opens === true)}
                    />
                  )
                })}
              </div>
            )
          })}
        </div>
        <p style={{ ...note, borderTop: `1px solid ${colors.border}` }}>{t("palette.hint")}</p>
      </div>
    </div>
  )
}

function Option({
  id,
  command,
  selected,
  onHover,
  onRun
}: {
  id: string
  command: Command
  selected: boolean
  onHover: () => void
  onRun: (newTab: boolean) => void
}) {
  const check = command.check()
  const reasonId = `${id}-reason`
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the combobox's ↑↓ and ↵ drive the options from the keyboard
    <div
      id={id}
      role="option"
      // Focus stays in the combobox (aria-activedescendant); -1 keeps the option out of the tab order.
      tabIndex={-1}
      aria-selected={selected}
      aria-disabled={!check.ok}
      aria-describedby={check.ok ? undefined : reasonId}
      onMouseMove={onHover}
      onClick={(e) => {
        if (check.ok) onRun(e.metaKey)
      }}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        minHeight: target,
        padding: "4px 10px",
        borderRadius: radius.control,
        background: selected ? colors.raised : "transparent",
        color: check.ok ? colors.text : colors.textSubtle,
        cursor: check.ok ? "pointer" : "default",
        fontSize: 13
      }}
    >
      <span style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
        <span style={ellipsis}>{command.label}</span>
        {command.detail ? <span style={{ ...ellipsis, fontSize: 12, color: colors.textMuted }}>{command.detail}</span> : null}
        {check.ok ? null : (
          <span id={reasonId} style={{ fontSize: 12, color: colors.textMuted }}>
            {check.reason}
          </span>
        )}
      </span>
      {command.shortcut ? <kbd style={kbd}>{command.shortcut}</kbd> : null}
    </div>
  )
}

const commandsButton = {
  display: "inline-flex",
  alignItems: "center",
  gap: 8,
  minHeight: target,
  padding: "0 10px",
  border: `1px solid ${colors.border}`,
  borderRadius: radius.control,
  background: "transparent",
  color: colors.text,
  fontSize: 12
} as const

const kbd = { fontFamily: fonts.mono, fontSize: 11, color: colors.textMuted } as const

const backdrop = {
  position: "fixed",
  inset: 0,
  zIndex: 50,
  display: "flex",
  justifyContent: "center",
  alignItems: "flex-start",
  paddingTop: 80,
  background: "rgba(0, 0, 0, 0.4)"
} as const

const panel = {
  width: 560,
  maxWidth: "90vw",
  display: "flex",
  flexDirection: "column",
  borderRadius: radius.item,
  border: `1px solid ${colors.border}`,
  background: colors.surface,
  color: colors.text,
  fontFamily: fonts.sans
} as const

const search = {
  minHeight: 40,
  padding: "0 14px",
  border: 0,
  borderBottom: `1px solid ${colors.border}`,
  background: "transparent",
  color: colors.text,
  fontSize: 14,
  outline: "none"
} as const

const heading = { padding: "8px 10px 4px", fontSize: 11, fontWeight: 600, color: colors.textMuted, textTransform: "uppercase" } as const

const note = { margin: 0, padding: "8px 12px", fontSize: 12, color: colors.textMuted } as const

const ellipsis = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } as const
