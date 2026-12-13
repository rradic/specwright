/** The sidebar's day groups (#59), newest first. */
export const DAY_GROUPS = ["today", "yesterday", "week", "older"] as const

export type DayGroup = (typeof DAY_GROUPS)[number]

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

/**
 * Which group a moment falls in, by calendar days in local time before `now`: Today, Yesterday,
 * Past 7 days (2 to 7 days back), else Older. A moment after `now` (another clock) counts as today.
 */
export function dayGroup(at: Date, now: Date): DayGroup {
  // Rounded, so a day of 23 or 25 hours (a DST change) still counts as one.
  const days = Math.round((startOfDay(now).getTime() - startOfDay(at).getTime()) / 86_400_000)
  if (days <= 0) return "today"
  if (days === 1) return "yesterday"
  if (days <= 7) return "week"
  return "older"
}

/** `items` in their groups, in group order, each keeping its order within the group; empty groups left out. */
export function groupByDay<T>(items: readonly T[], at: (item: T) => Date, now: Date): { group: DayGroup; items: T[] }[] {
  return DAY_GROUPS.map((group) => ({ group, items: items.filter((item) => dayGroup(at(item), now) === group) })).filter(
    (g) => g.items.length > 0
  )
}
