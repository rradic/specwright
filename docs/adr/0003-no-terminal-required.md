# Nothing requires a terminal

Every step SchInternal's sandcastle asks a person to type (`gh auth login`, `claude setup-token`, building the Docker image, `pnpm sandcastle --spec N`) is a button in Specwright. The engine runs inside the IDE in an Electron utility process, not as a CLI; a run outlives a closed window by keeping the app in the tray. GitHub access uses an OAuth device flow (or imports an existing `gh` login) and calls the REST API directly, so `gh` is not a dependency; tokens live in the OS keychain via Electron `safeStorage`, never in the repo or a dotfile.

## Considered Options

- Keep `gh` on the host as SchInternal does: no token handling, but every user must install and log in to it from a terminal.
- Ship the engine as a CLI the IDE spawns in a terminal: closer to today's loop, but a run's controls and state would be split between a PTY and the UI.
