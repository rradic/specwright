# Specwright's default sandbox image (spec #19): Node LTS, corepack, git and Claude Code.
# A project replaces it with its own `.specwright/Dockerfile`; the image is tagged
# `specwright-<repo-slug>:<hash of this file>`, so any edit means a new image to build.
FROM node:lts-bookworm

RUN apt-get update && apt-get install -y git curl \
  && rm -rf /var/lib/apt/lists/*

# The project's package manager (pnpm, yarn) through corepack; its `packageManager` field pins the version.
RUN corepack enable

# The sandbox shares the host's .git, whose worktree entries point at host paths absent in here:
# `git worktree prune` (or remove/repair/move) in here would delete the host's entries for every
# lane. A shim ahead of /usr/bin/git refuses them; `add` and `list` still work.
RUN printf '%s\n' '#!/bin/sh' \
  'prev=' \
  'for a in "$@"; do' \
  '  if [ "$prev" = worktree ]; then case "$a" in prune|remove|repair|move)' \
  '    echo "git worktree $a is disabled in the sandbox: .git is shared with the host." >&2; exit 1;; esac; break; fi' \
  '  prev=$a' \
  'done' \
  'exec /usr/bin/git "$@"' > /usr/local/bin/git && chmod +x /usr/local/bin/git

# The engine builds with the host's UID/GID, so files the agent writes in the bind-mounted
# worktree belong to the host user. The base image's `node` user becomes `agent`.
ARG AGENT_UID=1000
ARG AGENT_GID=1000
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node
USER ${AGENT_UID}:${AGENT_GID}

RUN curl -fsSL https://claude.ai/install.sh | bash
ENV PATH="/home/agent/.local/bin:$PATH"

# The worktree is mounted at /home/agent/workspace; the container idles until the engine execs into it.
WORKDIR /home/agent
ENTRYPOINT ["sleep", "infinity"]
