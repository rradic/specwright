import { contextBridge, ipcRenderer } from "electron"
import { bridgeKey, createBridge, ipcChannel } from "../shared/bridge"

contextBridge.exposeInMainWorld(
  bridgeKey,
  createBridge((name, payload) => ipcRenderer.invoke(ipcChannel(name), payload))
)
