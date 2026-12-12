/** A clock a test moves by hand: `sleep` resolves only when `advance` reaches its wake time. */
import type { Clock } from "./clock.js"

export interface FakeClock extends Clock {
  /** The wake times of the sleeps not yet over, earliest first. */
  pending(): number[]
  /** Resolves once some sleep is pending: the code under test has reached its next wait. */
  sleeping(): Promise<void>
  /** Moves time on by `ms` and wakes every sleep that is then over. */
  advance(ms: number): void
}

export function fakeClock(start: string): FakeClock {
  let now = Date.parse(start)
  let sleeps: { at: number; wake: () => void }[] = []
  const waiters: (() => void)[] = []

  const wakeWaiters = () => {
    if (sleeps.length === 0) return
    for (const w of waiters.splice(0)) w()
  }

  return {
    now: () => now,
    sleep(ms, signal) {
      return new Promise((resolve) => {
        if (signal?.aborted) return resolve()
        const entry = {
          at: now + Math.max(0, ms),
          wake: () => {
            sleeps = sleeps.filter((s) => s !== entry)
            resolve()
          }
        }
        sleeps.push(entry)
        signal?.addEventListener("abort", entry.wake, { once: true })
        wakeWaiters()
      })
    },
    pending: () => sleeps.map((s) => s.at).sort((a, b) => a - b),
    sleeping: () =>
      new Promise((resolve) => {
        waiters.push(resolve)
        wakeWaiters()
      }),
    advance(ms) {
      now += ms
      for (const s of sleeps.filter((s) => s.at <= now)) s.wake()
    }
  }
}
