import { createHash } from "node:crypto"

/** The hash a Library read takes and a save is checked against (brief §5): SHA-256 of the text, in hex. */
export const contentHash = (text: string) => createHash("sha256").update(text).digest("hex")
