/**
 * Monaco, the editor brief §9 names, loaded only when the artifact panel first shows code: the
 * editor API, the syntax colouring of the basic languages (no language services), and its one
 * worker bundled by Vite so nothing is fetched from a CDN.
 */
import * as monaco from "monaco-editor/editor/editor.api"
import "monaco-editor/basic-languages/monaco.contribution"
import EditorWorker from "monaco-editor/editor/editor.worker?worker"

self.MonacoEnvironment = { getWorker: () => new EditorWorker() }

export { monaco }
