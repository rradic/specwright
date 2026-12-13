/**
 * The engine process: one Electron `utilityProcess` per open project (spec #35, ticket #38). Main
 * forks it with `--project=<folder>` and `--poll-interval=<ms>`, and the GitHub token in its
 * environment (#42); it serves that project's engine
 * on its parent port through the engine's IPC adapter and makes no decision of its own.
 */

import { electronPortEndpoint, serveProject } from "@specwright/engine"
import type {} from "electron"
import { engineOptions } from "./args"

serveProject(electronPortEndpoint(process.parentPort), engineOptions(process.argv, process.env))
