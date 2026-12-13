import en from "../locales/en.json"

/** Every UI string's key, typed from `en.json`: a key missing there fails typecheck. */
export type MessageKey = keyof typeof en

export type MessageVars = Readonly<Record<string, string | number>>

/** The English text for `key`, with each `{name}` replaced by `vars.name`. */
export function t(key: MessageKey, vars: MessageVars = {}): string {
  return en[key].replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match))
}
