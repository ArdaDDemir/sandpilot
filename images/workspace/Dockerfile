FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
ARG CODEX_CLI_PACKAGE="@openai/codex@0.128.0"

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    bash \
    build-essential \
    ca-certificates \
    curl \
    git \
    iproute2 \
    jq \
    lsof \
    net-tools \
    openssh-client \
    procps \
    python3 \
    python3-pip \
    ripgrep \
    unzip \
  && corepack enable \
  && corepack prepare pnpm@9.15.0 --activate \
  && npm install -g "${CODEX_CLI_PACKAGE}" \
  && groupadd --gid 10001 agent \
  && useradd --uid 10001 --gid 10001 --create-home --shell /bin/bash agent \
  && mkdir -p /workspace \
  && chown -R agent:agent /workspace /home/agent \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace

USER agent

CMD ["sleep", "infinity"]
