import "@xterm/xterm/css/xterm.css"
import { Terminal } from "@xterm/xterm"
import { useEffect, useRef } from "react"
import { useBridge } from "../bridge/BridgeProvider"
import { t } from "../i18n/t"
import { colors, fonts, radius } from "../theme/tokens"

/** The image build's output as the runtime writes it, in a read-only terminal pane; mounted before the build starts so nothing is missed. */
export function ImageBuildPane() {
  const bridge = useBridge()
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = host.current
    if (!element) return
    const term = new Terminal({
      cols: 100,
      rows: 14,
      fontFamily: fonts.mono,
      fontSize: 12,
      // The runtime's output comes from a pipe, with bare line feeds.
      convertEol: true,
      disableStdin: true,
      theme: { background: colors.canvas, foreground: colors.text }
    })
    term.open(element)
    const off = bridge.on("imageOutput", (chunk) => term.write(chunk))
    return () => {
      off()
      term.dispose()
    }
  }, [bridge])

  return (
    <section
      aria-label={t("sandbox.output.label")}
      ref={host}
      style={{
        padding: 8,
        borderRadius: radius.control,
        border: `1px solid ${colors.border}`,
        background: colors.canvas,
        overflow: "hidden"
      }}
    />
  )
}
