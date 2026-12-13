/**
 * The engine's IPC adapter (#33): the engine runs in an Electron `utilityProcess` (ADR 0003) and
 * `serveEngine` carries its whole API over one message endpoint; `connectEngine` gives the other
 * side an `Engine` again. The adapter only translates messages: a call goes as its method name and
 * arguments, its result comes back as is, and an error crosses as its tag and message. Run events,
 * worker output, overview updates (#38) and Library changes (#73) each go on their own channel (a message kind), every
 * message in the order the engine produced it.
 *
 * Nothing here imports Electron: an `Endpoint` is any pair of "post" and "listen", so a test serves
 * the engine over a Node `MessageChannel` and the app over the utility process's parent port.
 */

import type { MessagePort } from "node:worker_threads"
import type { RunEvent } from "@specwright/core"
import type { Engine, OverviewUpdate, WorkerOutput } from "../build/engine.js"

/** One side of a message channel. `listen` returns a function that stops listening. */
export interface Endpoint {
  post(message: unknown): void
  listen(onMessage: (message: unknown) => void): () => void
}

/**
 * A side that is listening on an endpoint; `close` stops it and leaves the endpoint open. A server
 * sends nothing more after `close`, even for a call still running. A client cannot tell that the
 * other process died: the host must call `close()` when it exits, which rejects every pending call.
 */
export interface Closeable {
  close(): void
}

/** An error that crossed the adapter: the engine's `_tag` (absent for an untagged error) and message. */
export class EngineError extends Error {
  override readonly name = "EngineError"
  constructor(
    readonly _tag: string | undefined,
    message: string
  ) {
    super(message)
  }
}

type Streams = "subscribe" | "subscribeOutput" | "subscribeOverview" | "subscribeLibrary" | "buildImage"

type Request =
  | { readonly kind: "call"; readonly id: number; readonly method: string; readonly args: readonly unknown[] }
  | { readonly kind: "buildImage"; readonly id: number }

type Reply =
  | { readonly kind: "result"; readonly id: number; readonly value: unknown }
  | { readonly kind: "error"; readonly id: number; readonly tag?: string; readonly message: string }
  | { readonly kind: "image.output"; readonly id: number; readonly chunk: string }
  | { readonly kind: "run.event"; readonly event: RunEvent }
  | { readonly kind: "worker.output"; readonly output: WorkerOutput }
  | { readonly kind: "overview.update"; readonly update: OverviewUpdate }
  | { readonly kind: "library.change" }

const STREAMS: ReadonlySet<string> = new Set<Streams>([
  "subscribe",
  "subscribeOutput",
  "subscribeOverview",
  "subscribeLibrary",
  "buildImage"
])

/**
 * Serves `engine` on `endpoint`: answers every call and forwards every run event, worker output and
 * overview update. An engine still opening (a promise) is listened for at once: calls that arrive
 * meanwhile are answered once it is open, so a host can post before the engine is ready.
 */
export function serveEngine(engine: Engine | Promise<Engine>, endpoint: Endpoint): Closeable {
  let closed = false
  const post = (reply: Reply) => {
    if (!closed) endpoint.post(reply)
  }
  const ready = Promise.resolve(engine)
  const wire = (e: Engine) => {
    const offs = [
      e.subscribe((event) => post({ kind: "run.event", event })),
      e.subscribeOutput((output) => post({ kind: "worker.output", output })),
      e.subscribeOverview((update) => post({ kind: "overview.update", update })),
      e.subscribeLibrary(() => post({ kind: "library.change" }))
    ]
    return () => {
      for (const off of offs) off()
    }
  }
  // An engine already open is subscribed to before anything it emits next.
  const unsubscribe = engine instanceof Promise ? engine.then(wire) : Promise.resolve(wire(engine))

  const answer = async (id: number, run: (engine: Engine) => Promise<unknown>) => {
    try {
      post({ kind: "result", id, value: await run(await ready) })
    } catch (e) {
      post({ kind: "error", id, ...crossing(e) })
    }
  }

  const offRequests = endpoint.listen((message) => {
    const request = message as Request
    if (closed) return
    if (request.kind === "buildImage") {
      void answer(request.id, (e) => e.buildImage((chunk) => post({ kind: "image.output", id: request.id, chunk })))
    } else if (request.kind === "call") {
      void answer(request.id, async (e) => {
        const method = callable(e, request.method)
        return method.call(e, ...request.args)
      })
    } else {
      const unknown = request as { id?: unknown; kind?: unknown }
      if (typeof unknown.id === "number") {
        post({ kind: "error", id: unknown.id, message: `The engine has no request kind ${String(unknown.kind)}.` })
      }
    }
  })

  return {
    close() {
      closed = true
      offRequests()
      void unsubscribe.then((off) => off())
    }
  }
}

/** The engine on the other side of `endpoint`, as an `Engine`; `close` rejects every pending call. */
export function connectEngine(endpoint: Endpoint): Engine & Closeable {
  let next = 0
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (e: Error) => void; onOutput?: (chunk: string) => void }>()
  const eventListeners = new Set<(event: RunEvent) => void>()
  const outputListeners = new Set<(output: WorkerOutput) => void>()
  const overviewListeners = new Set<(update: OverviewUpdate) => void>()
  const libraryListeners = new Set<() => void>()

  const off = endpoint.listen((message) => {
    const reply = message as Reply
    switch (reply.kind) {
      case "run.event":
        for (const l of eventListeners) l(reply.event)
        return
      case "worker.output":
        for (const l of outputListeners) l(reply.output)
        return
      case "overview.update":
        for (const l of overviewListeners) l(reply.update)
        return
      case "library.change":
        for (const l of libraryListeners) l()
        return
      case "image.output":
        pending.get(reply.id)?.onOutput?.(reply.chunk)
        return
      case "result":
        pending.get(reply.id)?.resolve(reply.value)
        pending.delete(reply.id)
        return
      case "error":
        pending.get(reply.id)?.reject(new EngineError(reply.tag, reply.message))
        pending.delete(reply.id)
        return
    }
  })

  const request = (make: (id: number) => Request, onOutput?: (chunk: string) => void) =>
    new Promise<unknown>((resolve, reject) => {
      const id = next++
      pending.set(id, { resolve, reject, ...(onOutput ? { onOutput } : {}) })
      endpoint.post(make(id))
    })

  const streams: Pick<Engine, Streams> & Closeable = {
    buildImage: (onOutput) => request((id) => ({ kind: "buildImage", id }), onOutput) as ReturnType<Engine["buildImage"]>,
    subscribe(onEvent) {
      eventListeners.add(onEvent)
      return () => eventListeners.delete(onEvent)
    },
    subscribeOutput(onOutput) {
      outputListeners.add(onOutput)
      return () => outputListeners.delete(onOutput)
    },
    subscribeOverview(onUpdate) {
      overviewListeners.add(onUpdate)
      return () => overviewListeners.delete(onUpdate)
    },
    subscribeLibrary(onChange) {
      libraryListeners.add(onChange)
      return () => libraryListeners.delete(onChange)
    },
    close() {
      off()
      for (const p of pending.values()) p.reject(new EngineError(undefined, "The engine connection closed."))
      pending.clear()
    }
  }

  // Every other method is carried by name, so a method added to `Engine` needs no change here.
  return new Proxy(streams, {
    get(target, method, receiver) {
      if (typeof method !== "string" || method in target) return Reflect.get(target, method, receiver)
      if (method === "then") return undefined
      return (...args: unknown[]) => request((id) => ({ kind: "call", id, method, args }))
    }
  }) as Engine & Closeable
}

/** A Node `MessagePort` (`worker_threads`) as an endpoint: what the tests serve the engine over. */
export function portEndpoint(port: MessagePort): Endpoint {
  return {
    post: (message) => port.postMessage(message),
    listen(onMessage) {
      port.on("message", onMessage)
      return () => port.off("message", onMessage)
    }
  }
}

/**
 * An Electron port as an endpoint, typed by shape so nothing here imports Electron: it delivers
 * `{ data }` events. `process.parentPort` (the utility-process side) needs no `start`; a
 * `MessagePortMain` holds its messages until `start()`, which `listen` calls when the port has it.
 * The main process's `UtilityProcess` object is not covered: it emits the message itself, not `{ data }`.
 */
export function electronPortEndpoint(port: {
  postMessage(message: unknown): void
  start?(): void
  on(event: "message", listener: (event: { data: unknown }) => void): unknown
  off(event: "message", listener: (event: { data: unknown }) => void): unknown
}): Endpoint {
  return {
    post: (message) => port.postMessage(message),
    listen(onMessage) {
      const listener = (event: { data: unknown }) => onMessage(event.data)
      port.on("message", listener)
      port.start?.()
      return () => port.off("message", listener)
    }
  }
}

function callable(engine: Engine, method: string): (...args: readonly unknown[]) => unknown {
  const fn: unknown = Object.hasOwn(engine, method) ? (engine as unknown as Record<string, unknown>)[method] : undefined
  if (STREAMS.has(method) || typeof fn !== "function") throw new EngineError(undefined, `The engine has no call ${method}.`)
  return fn as (...args: readonly unknown[]) => unknown
}

function crossing(e: unknown): { tag?: string; message: string } {
  if (e instanceof Error) {
    const tag = (e as { _tag?: unknown })._tag
    return typeof tag === "string" ? { tag, message: e.message } : { message: e.message }
  }
  return { message: String(e) }
}
