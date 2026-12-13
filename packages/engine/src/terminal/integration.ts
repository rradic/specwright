/**
 * Shell integration for the terminal panel (spec #50, ticket #66): zsh and bash print OSC 133 marks
 * around prompts and commands, so the panel draws each command as a block. It is injected when the
 * shell starts and never touches the user's rc files: zsh reads its startup files from our folder
 * (`ZDOTDIR`), each of which reads the user's own first; bash starts with our `--init-file`, which
 * reads the user's files as a login shell would. Other shells start as plain login shells.
 */
import { mkdir, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, join } from "node:path"

/** Where the integration's scripts are written, once per app start. */
export const SHELL_INTEGRATION = join(homedir(), ".specwright", "shell-integration")

/** How to start a shell of the panel: the program, its arguments, the variables it adds, and whether it marks commands. */
export interface ShellLaunch {
  readonly file: string
  readonly args: readonly string[]
  readonly env: Readonly<Record<string, string>>
  readonly integrated: boolean
}

/**
 * How to start `shell` (a path, as `$SHELL`) as a login shell with integration from `dir` (where
 * `writeShellIntegration` wrote it; `undefined` when it could not, which gives a plain login shell). `userZdotdir` is the user's own `ZDOTDIR`, when set.
 */
export function shellLaunch(shell: string, dir: string | undefined, userZdotdir?: string): ShellLaunch {
  if (dir === undefined) return { file: shell, args: ["-l"], env: {}, integrated: false }
  switch (basename(shell)) {
    case "zsh":
      return {
        file: shell,
        args: ["-l"],
        env: {
          ZDOTDIR: join(dir, "zsh"),
          ...(userZdotdir === undefined || userZdotdir === "" ? {} : { SPECWRIGHT_USER_ZDOTDIR: userZdotdir })
        },
        integrated: true
      }
    case "bash":
      // A login shell ignores --init-file, so the script reads the login files itself.
      return { file: shell, args: ["--init-file", join(dir, "bash", "init.bash"), "-i"], env: { SPECWRIGHT_LOGIN: "1" }, integrated: true }
    default:
      return { file: shell, args: ["-l"], env: {}, integrated: false }
  }
}

/** Writes the integration's scripts into `dir`, replacing what an older version wrote. */
export async function writeShellIntegration(dir: string): Promise<void> {
  await mkdir(join(dir, "zsh"), { recursive: true })
  await mkdir(join(dir, "bash"), { recursive: true })
  await Promise.all([
    ...Object.entries(ZSH).map(([name, text]) => writeFile(join(dir, "zsh", name), text)),
    writeFile(join(dir, "bash", "init.bash"), BASH)
  ])
}

const HEADER =
  "# Specwright's terminal panel (shell integration). Written by Specwright on every start; your own files are read, never changed.\n"

/** A zsh startup file of ours: reads the user's file of the same name from their ZDOTDIR, then comes back to ours. */
const zshStage = (name: string) => `${HEADER}ZDOTDIR=\${SPECWRIGHT_USER_ZDOTDIR:-$HOME}
[[ -f $ZDOTDIR/${name} ]] && source $ZDOTDIR/${name}
SPECWRIGHT_USER_ZDOTDIR=$ZDOTDIR
ZDOTDIR=$__sw_zdotdir
`

/** Escapes what would end or split an OSC mark in a command line (`%`, `;`, BEL, ESC, CR, LF) as in a URL. */
const ENCODE = `__sw_encode() {
  local s=$1
  s=\${s//\\%/%25}
  s=\${s//;/%3B}
  s=\${s//$'\\a'/%07}
  s=\${s//$'\\e'/%1B}
  s=\${s//$'\\r'/%0D}
  s=\${s//$'\\n'/%0A}
  REPLY=$s
}
__sw_osc() { builtin printf '\\e]133;%s\\a' "$1"; }
`

const ZSH: Record<string, string> = {
  ".zshenv": `${HEADER}__sw_zdotdir=$ZDOTDIR
ZDOTDIR=\${SPECWRIGHT_USER_ZDOTDIR:-$HOME}
[[ -f $ZDOTDIR/.zshenv ]] && source $ZDOTDIR/.zshenv
SPECWRIGHT_USER_ZDOTDIR=$ZDOTDIR
ZDOTDIR=$__sw_zdotdir
`,
  ".zprofile": zshStage(".zprofile"),
  ".zshrc": `${HEADER}ZDOTDIR=\${SPECWRIGHT_USER_ZDOTDIR:-$HOME}
[[ -f $ZDOTDIR/.zshrc ]] && source $ZDOTDIR/.zshrc
# From here zsh reads the user's own .zlogin, and shells started inside this one start as without Specwright.
unset __sw_zdotdir SPECWRIGHT_USER_ZDOTDIR
if [[ -o interactive && -z $__sw_hooked ]]; then
  __sw_hooked=1
  __sw_running=
${ENCODE}
  __sw_precmd() {
    local code=$?
    [[ -n $__sw_running ]] && __sw_osc "D;$code"
    __sw_running=
    __sw_osc A
  }
  # Last of the precmd hooks, after a theme has built its prompt: mark where the command line starts.
  __sw_prompt() {
    [[ $PS1 == *$'\\e]133;B\\a'* ]] || PS1+=$'%{\\e]133;B\\a%}'
  }
  __sw_preexec() {
    __sw_running=1
    __sw_encode "$1"
    __sw_osc "C;cmdline_url=$REPLY"
  }
  precmd_functions=(__sw_precmd $precmd_functions __sw_prompt)
  preexec_functions+=(__sw_preexec)
fi
`
}

const BASH = `${HEADER}if [[ $SPECWRIGHT_LOGIN == 1 ]]; then
  unset SPECWRIGHT_LOGIN
  [[ -f /etc/profile ]] && . /etc/profile
  if [[ -f ~/.bash_profile ]]; then . ~/.bash_profile
  elif [[ -f ~/.bash_login ]]; then . ~/.bash_login
  elif [[ -f ~/.profile ]]; then . ~/.profile
  fi
else
  [[ -f ~/.bashrc ]] && . ~/.bashrc
fi
if [[ -z $__sw_hooked ]]; then
  __sw_hooked=1
  __sw_running=
  __sw_ready=
${ENCODE}
  __sw_precmd() {
    local code=$?
    __sw_ready=
    [[ -n $__sw_running ]] && __sw_osc "D;$code"
    __sw_running=
    __sw_osc A
    return $code
  }
  # Last of the prompt commands: mark where the command line starts, and that the next command is the user's.
  __sw_prompt() {
    [[ $PS1 == *$'\\e]133;B\\a'* ]] || PS1+=$'\\[\\e]133;B\\a\\]'
    __sw_ready=1
  }
  __sw_preexec() {
    # Only the first command after a prompt, never completion or our own prompt commands.
    [[ -n $__sw_ready && -z $COMP_LINE && $BASH_COMMAND != __sw_* ]] || return 0
    __sw_ready=
    __sw_running=1
    local line
    line=$(HISTTIMEFORMAT= builtin history 1)
    line=\${line#*[0-9]  }
    [[ $line == "$__sw_previous" ]] && line=$BASH_COMMAND
    __sw_previous=$line
    __sw_encode "$line"
    __sw_osc "C;cmdline_url=$REPLY"
  }
  if [[ -n $__bp_imported ]]; then
    # bash-preexec owns the DEBUG trap; join its hooks.
    precmd_functions=(__sw_precmd "\${precmd_functions[@]}" __sw_prompt)
    preexec_functions+=(__sw_preexec)
  else
    if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
      PROMPT_COMMAND=(__sw_precmd "\${PROMPT_COMMAND[@]}" __sw_prompt)
    else
      PROMPT_COMMAND="__sw_precmd\${PROMPT_COMMAND:+; $PROMPT_COMMAND}; __sw_prompt"
    fi
    trap '__sw_preexec' DEBUG
  fi
fi
`
