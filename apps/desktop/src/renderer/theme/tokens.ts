/**
 * Design tokens from the prototype: near-black surfaces, one accent for actions, links and
 * selection only, status colours for ticket states only (CODING_STANDARDS, Screens 1).
 */
export const colors = {
  canvas: "#0F0F10",
  surface: "#141415",
  raised: "#1E1E20",
  border: "#29292C",
  text: "#EDEDED",
  textMuted: "#A1A1A6",
  textSubtle: "#8A8A90",
  accent: "#4CC9F0",
  accentHover: "#8EDDF7",
  onAccent: "#0F0F10"
} as const

/** Ticket state colours; each state also has its shape and label (Screens 2). */
export const statusColors = {
  ready: "#B69CFF",
  running: "#F2B45A",
  done: "#5CC98B",
  failed: "#FF8A80",
  blocked: "#8A8A90"
} as const

export const fonts = {
  sans: "Inter, system-ui, sans-serif",
  mono: "'Geist Mono', ui-monospace, monospace"
} as const

/** The smallest hit target in the app, in px (Screens 6). */
export const target = 32

export const radius = { control: 8, item: 10 } as const

export const sizes = {
  topBar: 44,
  activityBar: 56,
  activityItem: 40,
  statusBar: 28
} as const
