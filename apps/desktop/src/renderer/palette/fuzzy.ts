/**
 * The command palette's fuzzy match (#84): every word of the query must be found in the text, as a
 * word's start (best), anywhere, as its letters in order within one word ("sesn" in "sessions"),
 * or in order across words (last). `undefined` when a word is not found; otherwise higher is
 * better. "84" finds "#84" as a word's start before "#184".
 */
export function fuzzyScore(query: string, text: string): number | undefined {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const haystack = text.toLowerCase()
  let score = 0
  for (const word of words) {
    const found = wordScore(word, haystack)
    if (found === undefined) return undefined
    score += found
  }
  return score
}

const WORD_START = /[\s#/:([-]/

function wordScore(word: string, text: string): number | undefined {
  let at = text.indexOf(word)
  let anywhere = false
  while (at >= 0) {
    const before = at === 0 ? " " : text[at - 1]
    if (before !== undefined && WORD_START.test(before)) return 3
    anywhere = true
    at = text.indexOf(word, at + 1)
  }
  if (anywhere) return 2
  if (text.split(/\s+/).some((w) => inOrder(word, w))) return 1
  return inOrder(word, text) ? 0.5 : undefined
}

function inOrder(word: string, text: string): boolean {
  let from = 0
  for (const letter of word) {
    const at = text.indexOf(letter, from)
    if (at < 0) return false
    from = at + 1
  }
  return true
}
