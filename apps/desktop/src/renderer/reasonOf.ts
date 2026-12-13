/** The words to show for a failure: an Error's message, else the value as text. */
export const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))
