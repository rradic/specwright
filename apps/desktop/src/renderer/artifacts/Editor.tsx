import type { editor } from "monaco-editor/editor/editor.api"
import { useEffect, useRef } from "react"

export interface CodeEditorProps {
  readonly value: string
  /** The file's path, for its language. */
  readonly path: string
  readonly readOnly: boolean
  readonly onChange?: (value: string) => void
  /** What a screen reader calls the editor. */
  readonly label: string
}

/**
 * Monaco on one text (#61): read-only for Preview, editable for Edit. A new `value` replaces the
 * text only when it differs, so typing is not interrupted by its own echo.
 */
export function CodeEditor({ value, path, readOnly, onChange, label }: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null)
  const instance = useRef<editor.IStandaloneCodeEditor | undefined>(undefined)
  const change = useRef(onChange)
  change.current = onChange
  const initial = useRef({ value, readOnly, label })

  useEffect(() => {
    let gone = false
    let dispose = () => {}
    void import("./monaco").then(({ monaco }) => {
      const element = host.current
      if (gone || element === null) return
      const extension = /\.[^./]+$/.exec(path)?.[0]
      const language = monaco.languages.getLanguages().find((l) => extension !== undefined && l.extensions?.includes(extension))?.id
      const model = monaco.editor.createModel(initial.current.value, language)
      const view = monaco.editor.create(element, {
        model,
        readOnly: initial.current.readOnly,
        ariaLabel: initial.current.label,
        theme: "vs-dark",
        automaticLayout: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        fontSize: 12.5
      })
      const subscription = model.onDidChangeContent(() => change.current?.(model.getValue()))
      instance.current = view
      dispose = () => {
        subscription.dispose()
        view.dispose()
        model.dispose()
        instance.current = undefined
      }
    })
    return () => {
      gone = true
      dispose()
    }
  }, [path])

  useEffect(() => {
    initial.current.value = value
    const model = instance.current?.getModel()
    if (model && model.getValue() !== value) model.setValue(value)
  }, [value])

  useEffect(() => {
    initial.current.readOnly = readOnly
    instance.current?.updateOptions({ readOnly })
  }, [readOnly])

  return <div ref={host} style={{ height: "100%", minHeight: 240 }} />
}
