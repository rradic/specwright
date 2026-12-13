/**
 * Specs and tickets in the artifact panel (#61): read one with the hash its source took, and save
 * an edit through the Tracker's `editBody`, which refuses it when the item changed since that read
 * (brief §5: `updated_at` on GitHub, a hash of the file on the local source). A refusal comes back
 * as a value with their text and hash, so the panel can show the diff and offer Overwrite (save
 * again against their hash) or Load theirs.
 */
import { planMarkReady, READY_FOR_AGENT } from "@specwright/core"
import { Conflict, Invalid, type Tracker } from "../tracker.js"

export type ItemTracker = Pick<Tracker, "item" | "editBody">

/** A spec or ticket as the panel edits it: its body without `## Log`, and the hash to save against. */
export interface ItemView {
  readonly number: number
  readonly title: string
  readonly body: string
  readonly hash: string
}

/** Saved, with the hash to save the next edit against; or refused, with what is there now. */
export type SaveItemResult =
  | { readonly ok: true; readonly hash: string }
  | { readonly ok: false; readonly theirs: string; readonly hash: string }

export async function readItem(tracker: ItemTracker, number: number): Promise<ItemView> {
  const { value } = await tracker.item(number)
  return { number: value.ticket.number, title: value.ticket.title, body: value.body, hash: value.hash }
}

export async function saveItem(tracker: ItemTracker, number: number, body: string, hash: string): Promise<SaveItemResult> {
  try {
    await tracker.editBody(number, body, hash)
  } catch (e) {
    if (!(e instanceof Conflict)) throw e
    const theirs = await readItem(tracker, number)
    return { ok: false, theirs: theirs.body, hash: theirs.hash }
  }
  return { ok: true, hash: (await readItem(tracker, number)).hash }
}

export type ReadyTracker = Pick<Tracker, "item" | "setLabels">

/**
 * "Mark ready-for-agent" (#84): adds the label to the ticket's own, writing nothing when it has
 * it already; `Invalid` for a closed ticket, which no run picks up.
 */
export async function markReady(tracker: ReadyTracker, number: number): Promise<void> {
  const { ticket } = (await tracker.item(number)).value
  const plan = planMarkReady(ticket)
  if (plan.kind === "closed") throw new Invalid(`#${number} is closed: a closed ticket can't be marked ${READY_FOR_AGENT}.`)
  if (plan.kind === "write") await tracker.setLabels(number, plan.labels)
}
