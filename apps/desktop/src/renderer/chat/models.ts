import { type MessageKey, t } from "../i18n/t"

/** The models a chat session may run (#59), in the engine's order (its `CHAT_MODELS`), with their names. */
export const CHAT_MODELS: readonly { readonly id: string; readonly label: MessageKey }[] = [
  { id: "claude-opus-5-5", label: "model.opus" },
  { id: "claude-sonnet-5-5", label: "model.sonnet" },
  { id: "claude-haiku-5-5", label: "model.haiku" }
]

/** A model's name; one this list does not know shows as its id. */
export const modelName = (id: string): string => {
  const known = CHAT_MODELS.find((m) => m.id === id)
  return known === undefined ? id : t(known.label)
}
