import type { SandboxRuntime, SandboxStatus } from "../../shared/bridge"
import { type MessageKey, t } from "../i18n/t"

/** The runtime's name, as the vendor writes it. */
export const runtimeName = (runtime: SandboxRuntime): string =>
  t(runtime === "docker" ? "sandbox.runtime.docker" : "sandbox.runtime.podman")

/** The sandbox's state in a sentence. */
export function sandboxText(status: SandboxStatus): string {
  const key: MessageKey =
    status.state === "running"
      ? status.image.state === "built"
        ? "sandbox.state.built"
        : status.image.state === "stale"
          ? "sandbox.state.stale"
          : "sandbox.state.missing"
      : status.state === "notRunning"
        ? "sandbox.state.notRunning"
        : "sandbox.state.notInstalled"
  return t(key, { runtime: runtimeName(status.runtime) })
}
