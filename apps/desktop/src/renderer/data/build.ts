import { laneRunToShow, nextLiveRuns } from "@specwright/core"
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import type { LiveRun, OutputBlock, RunEvent } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"

export const liveRunsKey = (project: string) => ["liveRuns", project] as const
export const runsKey = (project: string, spec?: number) => (spec === undefined ? ["runs", project] : ["runs", project, spec])
export const planKey = (project: string, spec: number) => ["buildPlan", project, spec] as const

/** The project's live runs, as main last told them; `applyRunEvent` follows their starts and finishes. */
export function useLiveRuns(project: string) {
  const bridge = useBridge()
  return useQuery({ queryKey: liveRunsKey(project), queryFn: () => bridge.liveRuns(project) })
}

/** Patches a live run event into the cache: the live runs follow it, and a lane's run list is read again when a run starts or ends. */
export function applyRunEvent(client: QueryClient, project: string, event: RunEvent): void {
  client.setQueryData<readonly LiveRun[]>(liveRunsKey(project), (live) =>
    live === undefined ? live : nextLiveRuns(live, { kind: "event", project, event })
  )
  if (event.kind === "run.start" || event.kind === "run.finish") void client.invalidateQueries({ queryKey: runsKey(project) })
}

/**
 * The run a lane's Build tab shows: its live run, else its latest. `run` is `undefined` while
 * either list loads and `null` when the lane has never run.
 */
export function useLaneRun(project: string, spec: number): { run: string | null | undefined; live: boolean; error?: unknown } {
  const live = useLiveRuns(project)
  const runs = useLaneRuns(project, spec)
  const error = live.error ?? runs.error
  if (error) return { run: undefined, live: false, error }
  if (live.data === undefined || runs.data === undefined) return { run: undefined, live: false }
  return laneRunToShow(live.data, runs.data, spec)
}

/** The lane's runs, newest first, as their log folders tell them. */
export function useLaneRuns(project: string, spec: number) {
  const bridge = useBridge()
  return useQuery({ queryKey: runsKey(project, spec), queryFn: () => bridge.runs({ project, spec }) })
}

/** A finished run's events and blocks, read once: a past run doesn't change (#55). */
export function usePastRun(project: string, spec: number, run: string) {
  const bridge = useBridge()
  return useQuery({
    queryKey: ["runHistory", project, spec, run],
    queryFn: () => bridge.runHistory({ project, spec, run }),
    staleTime: Infinity
  })
}

/**
 * Starts a run on the lane ("Build again", #55; the Build dialog with its Notify choice, #54): a refusal comes back as its reason. A started run
 * shows once its `run.start` arrives; the lane's runs and live runs are read again meanwhile.
 */
export function useStartRun(project: string, spec: number) {
  const bridge = useBridge()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (options: { readonly notify?: boolean }) => bridge.start({ project, spec, ...options }),
    onSuccess: (started) => {
      if (!started.ok) return
      void client.invalidateQueries({ queryKey: runsKey(project, spec) })
      void client.invalidateQueries({ queryKey: liveRunsKey(project) })
    }
  })
}

/** The lane's next round plan (the dry-run), for a lane with no run to show. */
export function useBuildPlan(project: string, spec: number) {
  const bridge = useBridge()
  return useQuery({ queryKey: planKey(project, spec), queryFn: () => bridge.buildPlan({ project, spec }) })
}

/** A run's events and output blocks: `history`, then the live stream, each `seq` once. */
export interface RunStream {
  readonly events: readonly RunEvent[]
  readonly blocks: readonly OutputBlock[]
}

/** Events in `seq` order; one without a `seq` (written before #51) keeps its place ahead of those with one. */
const bySeq = (a: { seq?: number | undefined }, b: { seq?: number | undefined }) => (a.seq ?? 0) - (b.seq ?? 0)

/**
 * Follows a run (spec #50, #52): listens to the live stream first, then reads `history`, and merges
 * both, skipping every event or block whose `seq` it already has, so reattaching to a run started
 * before the window opened loses nothing and shows nothing twice. `undefined` while history loads.
 */
export function useRunStream(project: string, spec: number, run: string): { stream?: RunStream; error?: unknown } {
  const bridge = useBridge()
  const [state, setState] = useState<{ stream?: RunStream; error?: unknown }>({})
  useEffect(() => {
    let mounted = true
    let loaded = false
    const seen = new Set<number>()
    const events: RunEvent[] = []
    const blocks: OutputBlock[] = []
    const fresh = (seq: number | undefined) => {
      if (seq === undefined) return true
      if (seen.has(seq)) return false
      seen.add(seq)
      return true
    }
    const publish = () => {
      if (mounted && loaded) setState({ stream: { events: [...events].sort(bySeq), blocks: [...blocks].sort(bySeq) } })
    }
    const offEvents = bridge.on("runEvent", (e) => {
      if (e.run !== run || !fresh(e.seq)) return
      events.push(e)
      publish()
    })
    const offBlocks = bridge.on("workerOutput", (b) => {
      if (b.run !== run || !fresh(b.seq)) return
      blocks.push(b)
      publish()
    })
    setState({})
    bridge.runHistory({ project, spec, run }).then(
      (history) => {
        for (const e of history.events) if (fresh(e.seq)) events.push(e)
        for (const b of history.blocks) if (fresh(b.seq)) blocks.push(b)
        loaded = true
        publish()
      },
      (error: unknown) => {
        if (mounted) setState({ error })
      }
    )
    return () => {
      mounted = false
      offEvents()
      offBlocks()
    }
  }, [bridge, project, spec, run])
  return state
}
