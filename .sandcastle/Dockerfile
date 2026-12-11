FROM node:22-bookworm

# Install system dependencies
RUN apt-get update && apt-get install -y \
  git \
  curl \
  jq \
  && rm -rf /var/lib/apt/lists/*

# Enable pnpm via corepack (the repo's package manager). corepack ships with the
# node base image; enabling it installs the `pnpm` shim, and the workspace's
# `packageManager` field pins the exact version at runtime.
RUN corepack enable

# GitHub CLI, which sandcastle expects in the image. Agents don't need it: the
# orchestrator inlines every ticket and spec into the prompts and does every
# GitHub call on the host.
RUN curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
       -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
  && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
       > /etc/apt/sources.list.d/github-cli.list \
  && apt-get update && apt-get install -y gh \
  && rm -rf /var/lib/apt/lists/*

# The sandbox shares the host's .git, whose worktree entries point at host paths absent in here:
# `git worktree prune` (or remove/repair/move) in here deletes the host's entries for every lane
# and kills the run. A shim ahead of /usr/bin/git refuses them; `add` and `list` still work.
RUN printf '%s\n' '#!/bin/sh' \
  'prev=' \
  'for a in "$@"; do' \
  '  if [ "$prev" = worktree ]; then case "$a" in prune|remove|repair|move)' \
  '    echo "git worktree $a is disabled in the sandbox: .git is shared with the host. Delete a temporary worktree with rm -rf; the orchestrator prunes on the host." >&2; exit 1;; esac; break; fi' \
  '  prev=$a' \
  'done' \
  'exec /usr/bin/git "$@"' > /usr/local/bin/git && chmod +x /usr/local/bin/git

# Build-args for UID/GID alignment: sandcastle docker build-image
# defaults these to the host user's UID/GID so image-built files
# and bind-mounted files share an owner without runtime chown.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

# Rename the base image's "node" user to "agent" and align UID/GID.
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node
USER ${AGENT_UID}:${AGENT_GID}

# Pre-provision the pinned pnpm version (package.json's `packageManager`) into the
# agent's corepack cache so the first `pnpm install` doesn't pay a download at runtime.
# Keep the two in step.
RUN corepack prepare pnpm@12.11.2 --activate

# Install Claude Code CLI
RUN curl -fsSL https://claude.ai/install.sh | bash

# Add Claude to PATH
ENV PATH="/home/agent/.local/bin:$PATH"

WORKDIR /home/agent

# In worktree sandbox mode, Sandcastle bind-mounts the git worktree at /home/agent/workspace
# and overrides the working directory to /home/agent/workspace at container start.
# Structure your Dockerfile so that /home/agent/workspace can serve as the project root.
ENTRYPOINT ["sleep", "infinity"]
