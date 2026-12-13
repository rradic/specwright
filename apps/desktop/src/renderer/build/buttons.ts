import type { CSSProperties } from "react"
import { colors, radius, target } from "../theme/tokens"

/** An outlined button (Screens 3: the rest are secondary). */
export function secondaryOf(disabled: boolean): CSSProperties {
  return {
    minHeight: target,
    padding: "0 12px",
    borderRadius: radius.control,
    border: `1px solid ${colors.border}`,
    background: "transparent",
    color: disabled ? colors.textSubtle : colors.text,
    cursor: disabled ? "not-allowed" : "pointer",
    font: "inherit",
    fontSize: 13
  }
}

export const secondary = secondaryOf(false)

/** The view's one filled button, in the accent (an action). */
export function primary(disabled: boolean): CSSProperties {
  return {
    ...secondaryOf(disabled),
    border: 0,
    background: disabled ? colors.raised : colors.accent,
    color: disabled ? colors.textSubtle : colors.onAccent,
    fontWeight: 600
  }
}
