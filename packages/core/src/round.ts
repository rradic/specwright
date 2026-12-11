/**
 * The round plan (spec #1, ticket #6; brief §4 "Round algorithm"), ported from SchInternal's
 * `planRound` in `.sandcastle/main.ts`. One output feeds the dry-run, the Build dialog and the
 * round view: the tickets that go now, why each other frontier ticket waits, and why a slot is
 * empty. Pure: plain data in, plain data out.
 */
import type { Priority } from "./priority.js"
import { comparePriority } from "./priority.js"
import { runsAlone, type Ticket } from "./ticket.js"

/** One Touches key a waiting ticket shares with a ticket already taken. */
export interface TouchesClash {
  readonly key: string
  readonly ticket: number
}

/** Why a frontier ticket waits for a later round, as a value and as a one-line sentence. */
export type RoundWaitReason =
  | { readonly kind: "after-alone"; readonly ticket: number; readonly sentence: string }
  | { readonly kind: "limit"; readonly sentence: string }
  | { readonly kind: "runs-alone"; readonly sentence: string }
  | { readonly kind: "touches"; readonly clashes: readonly TouchesClash[]; readonly sentence: string }

/** Why a round has a free slot. */
export type EmptySlotReason =
  | { readonly kind: "exhausted"; readonly sentence: string }
  | { readonly kind: "alone"; readonly ticket: number; readonly sentence: string }
  | { readonly kind: "touches"; readonly tickets: readonly number[]; readonly sentence: string }

export interface Going {
  readonly ticket: Ticket
  readonly priority: Priority
}

export interface RoundWaiting {
  readonly ticket: Ticket
  readonly reason: RoundWaitReason
}

export interface RoundInput {
  /** The frontier's ready tickets (`frontier(...).ready`), in any order. */
  readonly ready: readonly Ticket[]
  /** The spec's priorities (`prioritize(...)`); a ready ticket missing here ranks as "unblocks nothing". */
  readonly priorities: readonly Priority[]
  /** At most this many tickets go in one round. */
  readonly maxParallel: number
}

export interface RoundPlan {
  /** The tickets that go now, in priority order. */
  readonly goes: readonly Going[]
  /** Every other ready ticket with why it waits, in priority order. */
  readonly waits: readonly RoundWaiting[]
  /** `maxParallel` minus the tickets that go; `empty` says why, and is empty when nothing is free. */
  readonly slots: { readonly free: number; readonly empty: readonly EmptySlotReason[] }
}

const LIMIT: RoundWaitReason = { kind: "limit", sentence: "parallel limit reached" }
const RUNS_ALONE: RoundWaitReason = { kind: "runs-alone", sentence: "runs alone" }
const EXHAUSTED: EmptySlotReason = { kind: "exhausted", sentence: "frontier exhausted" }

/**
 * Greedy over the ready tickets in priority order, up to `maxParallel`: a ticket whose Touches meet
 * a taken ticket's waits; a ticket that runs alone goes only first, and then nothing joins it.
 */
export function planRound({ ready, priorities, maxParallel }: RoundInput): RoundPlan {
  const byNumber = new Map(priorities.map((p) => [p.number, p]))
  const ranked = ready
    .map((ticket) => ({ ticket, priority: byNumber.get(ticket.number) ?? unranked(ticket.number) }))
    .sort((a, b) => comparePriority(a.priority, b.priority))

  const goes: Going[] = []
  const waits: RoundWaiting[] = []
  const held = new Map<string, number>()
  for (const going of ranked) {
    const { ticket } = going
    const first = goes[0]
    const reason =
      first && runsAlone(first.ticket)
        ? afterAlone(first.ticket.number)
        : goes.length >= maxParallel
          ? LIMIT
          : first && runsAlone(ticket)
            ? RUNS_ALONE
            : clashWith(ticket, held)
    if (reason) {
      waits.push({ ticket, reason })
      continue
    }
    goes.push(going)
    for (const key of ticket.touches ?? []) held.set(key, ticket.number)
  }

  const free = Math.max(0, maxParallel - goes.length)
  return { goes, waits, slots: { free, empty: free > 0 ? emptyReasons(waits) : [] } }
}

const unranked = (number: number): Priority => ({ number, chain: 0, unblocks: 0, reason: "unblocks nothing" })

const afterAlone = (ticket: number): RoundWaitReason => ({ kind: "after-alone", ticket, sentence: `#${ticket} runs alone` })

function clashWith(ticket: Ticket, held: ReadonlyMap<string, number>): RoundWaitReason | undefined {
  const clashes = [...(ticket.touches ?? [])].flatMap((key) => {
    const holder = held.get(key)
    return holder === undefined ? [] : [{ key, ticket: holder }]
  })
  if (!clashes.length) return undefined
  return { kind: "touches", clashes, sentence: `touches ${clashes.map((c) => `\`${c.key}\` (#${c.ticket})`).join(", ")}` }
}

/** Why the free slots stay empty, from the waiting tickets; the frontier ran out when none wait. */
function emptyReasons(waits: readonly RoundWaiting[]): EmptySlotReason[] {
  const reasons: EmptySlotReason[] = []
  const after = waits.find((w) => w.reason.kind === "after-alone")?.reason
  if (after?.kind === "after-alone") reasons.push({ kind: "alone", ticket: after.ticket, sentence: `#${after.ticket} runs alone` })
  for (const w of waits) {
    if (w.reason.kind === "runs-alone") reasons.push({ kind: "alone", ticket: w.ticket.number, sentence: `#${w.ticket.number} runs alone` })
  }
  const clashed = waits.filter((w) => w.reason.kind === "touches").map((w) => w.ticket.number)
  if (clashed.length)
    reasons.push({ kind: "touches", tickets: clashed, sentence: `Touches clash: ${clashed.map((n) => `#${n}`).join(", ")}` })
  return reasons.length ? reasons : [EXHAUSTED]
}
