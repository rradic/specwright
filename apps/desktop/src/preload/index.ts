import { contextBridge, ipcRenderer } from "electron"
import { bridgeKey, createBridge, ipcChannel } from "../shared/bridge"

contextBridge.exposeInMainWorld(
  bridgeKey,
  createBridge(
    (name, payload) => ipcRenderer.invoke(ipcChannel(name), payload),
    (ipcName, listener) => {
      const forward = (_event: unknown, payload: unknown) => listener(payload)
      ipcRenderer.on(ipcName, forward)
      return () => {
        ipcRenderer.off(ipcName, forward)
      }
    }
  )
)
