/**
 * The app's own state in `~/.specwright/app.db`, through `node:sqlite` (spec #35): what the app
 * remembers across launches, not anything about a project's specs. Forward-only migrations, numbered
 * SQL in `MIGRATIONS`, run on open and recorded in `schema_version`; a later spec appends its own.
 */
import { mkdirSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { parse } from "yaml"
import { CONFIG_FILE } from "../config.js"

/** Where the app keeps its state: `~/.specwright/app.db`. */
export const APP_DB = join(homedir(), ".specwright", "app.db")

/** A project's source as its picker shows it; `unset` until `.specwright/project.yaml` exists. */
export type ProjectSource = "local" | "github" | "unset"

export interface ProjectSummary {
  readonly path: string
  readonly name: string
  readonly source: ProjectSource
}

export interface RecentProject extends ProjectSummary {
  /** ISO 8601. */
  readonly lastOpened: string
}

export interface Bounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface WindowRecord {
  readonly project: string
  readonly bounds: Bounds
}

/** Whose credential: the Claude build credential, or the GitHub account. Global to the user, not per project. */
export type CredentialKind = "claude" | "github"

/** A credential as the app may show it: never the secret, only what names it. */
export interface CredentialSummary {
  readonly kind: CredentialKind
  /** For Claude, `oauthToken` or `apiKey`; for GitHub, the login. */
  readonly label: string
  /** The secret's last four characters, so the user can tell two apart. */
  readonly lastFour: string
  /** For GitHub, the account's avatar URL. */
  readonly avatar?: string
  /** Set once GitHub answered 401 to the token: it was revoked or expired, and the account must be connected again. */
  readonly reconnect?: true
}

/** A credential as stored: `blob` is the secret encrypted by main (`safeStorage`); the engine never sees it in clear here. */
export interface StoredCredential extends CredentialSummary {
  readonly blob: Uint8Array
}

/** What a tab shows within its project (#47): a spec by its number, a run by its id, or onboarding (`ref` empty). */
export interface Tab {
  readonly kind: "spec" | "run" | "onboarding"
  readonly ref: string
}

/** A project's open tabs, in the order the tab bar shows them, and the active one if any. */
export interface ProjectTabs {
  readonly tabs: readonly Tab[]
  readonly active?: Tab
}

export interface AppState {
  /** The highest migration applied. */
  schemaVersion(): number
  /** Records that `project` was opened at `at`, making it the most recent. */
  recordOpened(project: ProjectSummary, at?: Date): void
  /** Recent projects, most recently opened first. */
  recentProjects(): readonly RecentProject[]
  /** A window for `project` is open at `bounds`. */
  windowOpened(project: string, bounds: Bounds): void
  /** The open window for `project` moved or resized. */
  windowMoved(project: string, bounds: Bounds): void
  /** The user closed `project`'s window; it does not reopen on launch. Ignored once `quitting()` was called. */
  windowClosed(project: string): void
  /** The app is quitting: windows closing from now on keep their open-at-quit flag. */
  quitting(): void
  /** The windows still open when the app last quit, in the order they were first opened. */
  windowsOpenAtQuit(): readonly WindowRecord[]
  /** Where `project`'s window last was, open or not. */
  lastBounds(project: string): Bounds | undefined
  /** Stores `credential`, replacing the one of its kind: one row per kind. */
  saveCredential(credential: StoredCredential): void
  /** The stored credential of `kind`, blob included. */
  credential(kind: CredentialKind): StoredCredential | undefined
  /** Every stored credential without its blob, by kind. */
  credentials(): readonly CredentialSummary[]
  removeCredential(kind: CredentialKind): void
  /** Marks the stored credential of `kind` as refused by its service; saving one of that kind clears the mark. */
  markReconnect(kind: CredentialKind): void
  /** An app setting the user changed (e.g. `githubClientId`); `undefined` while it keeps its default. */
  setting(key: string): string | undefined
  /** Stores a setting; `undefined` puts back its default. */
  saveSetting(key: string, value: string | undefined): void
  /** `project`'s open tabs as last saved; none for a project never saved. */
  tabs(project: string): ProjectTabs
  /** Replaces `project`'s tabs; an `active` tab not among `tabs` is dropped. */
  saveTabs(project: string, tabs: ProjectTabs): void
  close(): void
}

/** Migration `n` is `MIGRATIONS[n - 1]`. Never edit one that has shipped; append a new one. */
const MIGRATIONS: readonly string[] = [
  `CREATE TABLE recent_projects (
     path TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     source TEXT NOT NULL CHECK (source IN ('local', 'github', 'unset')),
     last_opened TEXT NOT NULL
   );
   CREATE TABLE windows (
     project TEXT PRIMARY KEY,
     x INTEGER NOT NULL,
     y INTEGER NOT NULL,
     width INTEGER NOT NULL,
     height INTEGER NOT NULL,
     open_at_quit INTEGER NOT NULL DEFAULT 0
   );`,
  `CREATE TABLE credentials (
     kind TEXT PRIMARY KEY CHECK (kind IN ('claude', 'github')),
     blob BLOB NOT NULL,
     label TEXT NOT NULL,
     last_four TEXT NOT NULL
   );`,
  `ALTER TABLE credentials ADD COLUMN avatar TEXT;
   ALTER TABLE credentials ADD COLUMN reconnect INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE settings (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   );`,
  `CREATE TABLE tabs (
     project TEXT NOT NULL,
     position INTEGER NOT NULL,
     kind TEXT NOT NULL CHECK (kind IN ('spec', 'run', 'onboarding')),
     ref TEXT NOT NULL,
     active INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (project, position),
     UNIQUE (project, kind, ref)
   );`
]

function migrate(db: DatabaseSync): void {
  db.exec("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)")
  const row = db.prepare("SELECT MAX(version) AS version FROM schema_version").get() as { version: number | null }
  const current = row.version ?? 0
  MIGRATIONS.slice(current).forEach((sql, i) => {
    db.exec("BEGIN")
    try {
      db.exec(sql)
      db.prepare("INSERT INTO schema_version (version, applied_at) VALUES (?, ?)").run(current + i + 1, new Date().toISOString())
      db.exec("COMMIT")
    } catch (e) {
      db.exec("ROLLBACK")
      throw e
    }
  })
}

/** Opens (creating it and its folder if needed) the app database at `file` and migrates it. */
export function openAppState(file: string = APP_DB): AppState {
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  migrate(db)

  const toBounds = (r: Record<string, unknown>): Bounds => ({
    x: Number(r.x),
    y: Number(r.y),
    width: Number(r.width),
    height: Number(r.height)
  })
  const upsertWindow = db.prepare(
    `INSERT INTO windows (project, x, y, width, height, open_at_quit) VALUES (:project, :x, :y, :width, :height, :open)
     ON CONFLICT (project) DO UPDATE SET x = :x, y = :y, width = :width, height = :height, open_at_quit = :open`
  )
  const setBounds = db.prepare("UPDATE windows SET x = :x, y = :y, width = :width, height = :height WHERE project = :project")
  const round = (b: Bounds) => ({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) })

  let quitting = false

  return {
    schemaVersion: () => (db.prepare("SELECT MAX(version) AS version FROM schema_version").get() as { version: number }).version,
    recordOpened: (project, at = new Date()) => {
      db.prepare(
        `INSERT INTO recent_projects (path, name, source, last_opened) VALUES (?, ?, ?, ?)
         ON CONFLICT (path) DO UPDATE SET name = excluded.name, source = excluded.source, last_opened = excluded.last_opened`
      ).run(project.path, project.name, project.source, at.toISOString())
    },
    recentProjects: () =>
      db
        .prepare("SELECT path, name, source, last_opened FROM recent_projects ORDER BY last_opened DESC")
        .all()
        .map((r) => ({
          path: String(r.path),
          name: String(r.name),
          source: r.source as ProjectSource,
          lastOpened: String(r.last_opened)
        })),
    windowOpened: (project, bounds) => {
      upsertWindow.run({ project, ...round(bounds), open: 1 })
    },
    windowMoved: (project, bounds) => {
      setBounds.run({ project, ...round(bounds) })
    },
    quitting: () => {
      quitting = true
    },
    windowClosed: (project) => {
      if (quitting) return
      db.prepare("UPDATE windows SET open_at_quit = 0 WHERE project = ?").run(project)
    },
    windowsOpenAtQuit: () =>
      db
        .prepare("SELECT project, x, y, width, height FROM windows WHERE open_at_quit = 1 ORDER BY rowid")
        .all()
        .map((r) => ({ project: String(r.project), bounds: toBounds(r) })),
    lastBounds: (project) => {
      const row = db.prepare("SELECT x, y, width, height FROM windows WHERE project = ?").get(project)
      return row === undefined ? undefined : toBounds(row)
    },
    saveCredential: ({ kind, blob, label, lastFour, avatar }) => {
      db.prepare(
        `INSERT INTO credentials (kind, blob, label, last_four, avatar, reconnect) VALUES (?, ?, ?, ?, ?, 0)
         ON CONFLICT (kind) DO UPDATE SET blob = excluded.blob, label = excluded.label, last_four = excluded.last_four,
           avatar = excluded.avatar, reconnect = 0`
      ).run(kind, blob, label, lastFour, avatar ?? null)
    },
    credential: (kind) => {
      const row = db.prepare(`SELECT ${SUMMARY_COLUMNS}, blob FROM credentials WHERE kind = ?`).get(kind)
      return row === undefined ? undefined : { ...toSummary(row), blob: new Uint8Array(row.blob as Uint8Array) }
    },
    credentials: () => db.prepare(`SELECT ${SUMMARY_COLUMNS} FROM credentials ORDER BY kind`).all().map(toSummary),
    removeCredential: (kind) => {
      db.prepare("DELETE FROM credentials WHERE kind = ?").run(kind)
    },
    markReconnect: (kind) => {
      db.prepare("UPDATE credentials SET reconnect = 1 WHERE kind = ?").run(kind)
    },
    setting: (key) => {
      const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key)
      return row === undefined ? undefined : String(row.value)
    },
    saveSetting: (key, value) => {
      if (value === undefined) db.prepare("DELETE FROM settings WHERE key = ?").run(key)
      else
        db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value)
    },
    tabs: (project) => {
      const rows = db.prepare("SELECT kind, ref, active FROM tabs WHERE project = ? ORDER BY position").all(project)
      const tabs = rows.map((r) => ({ kind: r.kind as Tab["kind"], ref: String(r.ref) }))
      const active = tabs[rows.findIndex((r) => Number(r.active) === 1)]
      return active === undefined ? { tabs } : { tabs, active }
    },
    saveTabs: (project, { tabs, active }) => {
      const insert = db.prepare("INSERT INTO tabs (project, position, kind, ref, active) VALUES (?, ?, ?, ?, ?)")
      db.exec("BEGIN")
      try {
        db.prepare("DELETE FROM tabs WHERE project = ?").run(project)
        tabs.forEach((tab, i) => {
          insert.run(project, i, tab.kind, tab.ref, active?.kind === tab.kind && active.ref === tab.ref ? 1 : 0)
        })
        db.exec("COMMIT")
      } catch (e) {
        db.exec("ROLLBACK")
        throw e
      }
    },
    close: () => db.close()
  }
}

const SUMMARY_COLUMNS = "kind, label, last_four, avatar, reconnect"

function toSummary(r: Record<string, unknown>): CredentialSummary {
  return {
    kind: r.kind as CredentialKind,
    label: String(r.label),
    lastFour: String(r.last_four),
    ...(typeof r.avatar === "string" ? { avatar: r.avatar } : {}),
    ...(Number(r.reconnect) === 1 ? { reconnect: true as const } : {})
  }
}

/** A folder as the project picker shows it: its folder name and the source its `project.yaml` names. */
export async function describeProject(root: string): Promise<ProjectSummary> {
  const path = resolve(root)
  let source: ProjectSource = "unset"
  try {
    const yaml: unknown = parse(await readFile(join(path, CONFIG_FILE), "utf8"))
    const named = (yaml as { source?: unknown } | null)?.source
    if (named === "local" || named === "github") source = named
  } catch {
    // No readable project.yaml yet: the project is not set up (onboarding comes in a later ticket).
  }
  return { path, name: basename(path), source }
}
