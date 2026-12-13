import { dayGroup } from "../chat/days"
import { type MessageKey, t } from "../i18n/t"

const dayLabel: Record<"today" | "yesterday" | "week", MessageKey> = {
  today: "sessions.day.today",
  yesterday: "sessions.day.yesterday",
  week: "sessions.day.week"
}

const month = new Intl.DateTimeFormat("en", { month: "long", year: "numeric" })

/**
 * The Sessions screen's date groups (#81): Today, Yesterday, Last 7 days, then one per month, by
 * calendar days in local time before `now` as the chat sidebar counts them. `items` come newest
 * first, so the groups do too; each keeps its items' order.
 */
export function groupByDate<T>(items: readonly T[], at: (item: T) => Date, now: Date): { label: string; items: T[] }[] {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const when = at(item)
    const day = dayGroup(when, now)
    const label = day === "older" ? month.format(when) : t(dayLabel[day])
    groups.set(label, [...(groups.get(label) ?? []), item])
  }
  return [...groups].map(([label, grouped]) => ({ label, items: grouped }))
}
