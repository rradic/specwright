import { type ReactNode, useId } from "react"
import { colors, radius } from "../theme/tokens"

/** A modal confirmation: its title names it for screen readers, Escape cancels. */
export function Dialog({ title, onCancel, children }: { title: string; onCancel: () => void; children: ReactNode }) {
  const titleId = useId()
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel()
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 20,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(0, 0, 0, 0.5)"
      }}
    >
      <div
        style={{
          width: 420,
          padding: 16,
          borderRadius: radius.item,
          border: `1px solid ${colors.border}`,
          background: colors.surface,
          display: "flex",
          flexDirection: "column",
          gap: 12
        }}
      >
        <h2 id={titleId} style={{ margin: 0, fontSize: 15 }}>
          {title}
        </h2>
        {children}
      </div>
    </div>
  )
}

/** A dialog's buttons, at its end. */
export const Buttons = ({ children }: { children: ReactNode }) => (
  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>{children}</div>
)
