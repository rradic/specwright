import ReactMarkdown from "react-markdown"
import { colors } from "../theme/tokens"

/**
 * Markdown rendered for Preview. Raw HTML stays text (react-markdown's default), and a link shows
 * as text: following it would navigate the app's own window.
 */
export function Markdown({ text }: { text: string }) {
  return (
    <div style={{ fontSize: 13.5, lineHeight: 1.6, color: colors.text }}>
      <ReactMarkdown components={{ a: ({ children }) => <span style={{ textDecoration: "underline" }}>{children}</span> }}>
        {text}
      </ReactMarkdown>
    </div>
  )
}
