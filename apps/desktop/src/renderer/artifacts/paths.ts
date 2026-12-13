/** A path as the panel and cards show it: relative to the project when inside it. */
export const shownPath = (project: string | null, path: string): string =>
  project !== null && path.startsWith(`${project}/`) ? path.slice(project.length + 1) : path

export const isMarkdown = (path: string): boolean => /\.(md|markdown)$/i.test(path)
