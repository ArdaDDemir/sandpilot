FROM node:26-bookworm-slim

ENV LANG=C.UTF-8
ARG CODEX_CLI_PACKAGE="@openai/codex@0.180.0"
# More agents, for example "@anthropic-ai/claude-code@2.1.358 @opencode/cli@2.7.0".
ARG EXTRA_AGENT_PACKAGES=""

RUN export DEBIAN_FRONTEND=noninteractive \
  && apt-get update \
  && apt-get install -y --no-install-recommends \
    bash \
    build-essential \
    ca-certificates \
    curl \
    git \
    iproute2 \
    jq \
    less \
    lsof \
    nano \
    net-tools \
    openssh-client \
    procps \
    python3 \
    python3-pip \
    ripgrep \
    unzip \
  && npm install -g pnpm@9.15.0 "${CODEX_CLI_PACKAGE}" ${EXTRA_AGENT_PACKAGES} \
  && npm cache clean --force \
  && groupadd --gid 10001 agent \
  && useradd --uid 10001 --gid 10001 --create-home --shell /bin/bash agent \
  && mkdir -p /workspace \
  && chown -R agent:agent /workspace /home/agent \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace

USER agent

CMD ["sleep", "infinity"]
