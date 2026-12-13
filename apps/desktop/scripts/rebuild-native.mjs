// Rebuilds native modules against Electron's ABI after install, on the host only. The sandbox sets
// ELECTRON_SKIP_BINARY_DOWNLOAD and has no Electron binary, so it skips this and the gates run on
// Node's ABI.
import { spawnSync } from "node:child_process"

if (process.env.ELECTRON_SKIP_BINARY_DOWNLOAD) {
  console.log("rebuild-native: ELECTRON_SKIP_BINARY_DOWNLOAD is set, skipping the Electron rebuild")
} else {
  const result = spawnSync("electron-builder", ["install-app-deps"], { stdio: "inherit", shell: process.platform === "win32" })
  process.exit(result.status ?? 1)
}
