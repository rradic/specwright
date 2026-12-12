/**
 * The minimal `.specwright/project.yaml` loader (spec #11). It reads `source`, `base` and
 * `paths.specs` and ignores every other key, so later specs can add theirs (spec 4 extends it).
 */
import { readFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { Data, Result, Schema, type SchemaIssue } from "effect"
import { parse } from "yaml"

export const CONFIG_FILE = join(".specwright", "project.yaml")
const DEFAULT_SPECS = "specs/"

/** The project's config, with `paths.specs` resolved to an absolute path under the root. */
export interface ProjectConfig {
  readonly source: "local" | "github"
  readonly base: string
  readonly paths: { readonly specs: string }
}

/** Unknown keys are stripped, not rejected: Schema's default for excess properties is "ignore". */
const ProjectYaml = Schema.Struct({
  source: Schema.Literals(["local", "github"]),
  base: Schema.NonEmptyString,
  paths: Schema.optionalKey(Schema.Struct({ specs: Schema.optionalKey(Schema.NonEmptyString) }))
})
const decodeProjectYaml = Schema.decodeUnknownResult(ProjectYaml)

/** Why the config could not be loaded: no file, a file that cannot be read, unparsable YAML, or a field with a wrong value. */
export class ConfigError extends Data.TaggedError("ConfigError")<{
  readonly reason: "missing" | "unreadable" | "yaml" | "invalid"
  readonly file: string
  /** The dotted path of the offending field, when one is to blame. */
  readonly field?: string
  readonly message: string
}> {}

/** Loads `<root>/.specwright/project.yaml`. Rejects with a `ConfigError` naming the file and field. */
export async function loadProjectConfig(root: string): Promise<ProjectConfig> {
  const file = resolve(root, CONFIG_FILE)
  let text: string
  try {
    text = await readFile(file, "utf8")
  } catch (e) {
    const reason = (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable"
    throw new ConfigError({ reason, file, message: `Cannot read ${file}: ${(e as Error).message}` })
  }
  let json: unknown
  try {
    json = parse(text)
  } catch (e) {
    throw new ConfigError({ reason: "yaml", file, message: `Invalid YAML in ${file}: ${(e as Error).message}` })
  }
  const decoded = decodeProjectYaml(json ?? {})
  if (Result.isFailure(decoded)) {
    const field = firstPath(decoded.failure.issue)
    throw new ConfigError({
      reason: "invalid",
      file,
      ...(field === undefined ? {} : { field }),
      message: `Invalid ${field ?? "config"} in ${file}: ${decoded.failure.message}`
    })
  }
  const { source, base, paths } = decoded.success
  return { source, base, paths: { specs: resolve(root, paths?.specs ?? DEFAULT_SPECS) } }
}

/** The dotted path of the first field an issue points at, e.g. `paths.specs`. */
function firstPath(issue: SchemaIssue.Issue, prefix: ReadonlyArray<PropertyKey> = []): string | undefined {
  if (issue._tag === "Pointer") return firstPath(issue.issue, [...prefix, ...issue.path])
  if (issue._tag === "Composite" || issue._tag === "AnyOf") {
    for (const inner of issue.issues) {
      const path = firstPath(inner, prefix)
      if (path !== undefined) return path
    }
  }
  return prefix.length > 0 ? prefix.map(String).join(".") : undefined
}
