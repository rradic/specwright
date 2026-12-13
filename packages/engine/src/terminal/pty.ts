/**
 * The `Pty` port (spec #50, ticket #65): what the terminal needs of a pseudo-terminal. Main
 * implements it over node-pty; tests use `fakePtys`.
 */

/** A terminal's size, in character cells. */
export interface PtySize {
  readonly cols: number
  readonly rows: number
}

export interface PtyOptions extends PtySize {
  /** The folder the shell starts in. */
  readonly cwd: string
}

/** A running shell in a pseudo-terminal. */
export interface Pty {
  onData(listener: (data: string) => void): void
  onExit(listener: (event: { exitCode: number }) => void): void
  write(data: string): void
  resize(size: PtySize): void
  kill(): void
}

/** Starts the user's shell in a pseudo-terminal. */
export type SpawnPty = (options: PtyOptions) => Pty
