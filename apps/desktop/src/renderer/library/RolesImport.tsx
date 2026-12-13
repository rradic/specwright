import { useAddRolesImport, useRolesMap } from "../data/library"
import { t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { secondaryButton } from "../settings/buttons"
import { note } from "./parts"

/**
 * "Add to CLAUDE.md" on the Rules tab (#79, ADR 0008): appends `@.specwright/roles.md` to the
 * project's `CLAUDE.md` only on the user's click. Hidden once the line is there, and while (or
 * when) the map's state can't be read, as in a window without a project.
 */
export function RolesImport({ project }: { project: string }) {
  const map = useRolesMap(project)
  const add = useAddRolesImport(project)
  if (map.data === undefined || map.data.imported) return null
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <p style={note}>{t("library.rules.rolesImport")}</p>
      <button
        type="button"
        disabled={add.isPending}
        onClick={() => add.mutate()}
        style={{ ...secondaryButton(add.isPending), alignSelf: "flex-start" }}
      >
        {t("library.rules.rolesImport.add")}
      </button>
      {add.error ? (
        <p role="alert" style={note}>
          {reasonOf(add.error)}
        </p>
      ) : null}
    </div>
  )
}
