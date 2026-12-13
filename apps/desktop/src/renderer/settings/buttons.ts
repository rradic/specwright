import type { CSSProperties } from "react"
import { colors, radius, target } from "../theme/tokens"

/** An outlined button: Settings' actions are all secondary (CODING_STANDARDS, Screens 3). */
export function secondaryButton(disabled = false): CSSProperties {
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
