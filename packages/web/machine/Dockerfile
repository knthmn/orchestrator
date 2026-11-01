FROM debian:trixie-slim

ARG MISE_VERSION=v2026.10.15
ARG MISE_SHA256_ARM64=3abbaac305a465ef038eb4ea07b961c037a8b639108005e43f8e2c00a8f67c11
ARG MISE_SHA256_X64=e3b186d4c70627f27037be615becaf4acfb30e41fb6a1819486717dc94e4e2a9
ARG UV_VERSION=0.13.3
ARG NODE_VERSION=24

ENV PATH=/root/.local/share/mise/shims:/root/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    build-essential ca-certificates curl e2fsprogs fd-find file git jq less \
    openssh-server procps psmisc python3 python3-pip python3-venv ripgrep \
    tzdata unzip wget xz-utils zip \
  && rm -rf /var/lib/apt/lists/*

RUN case "$(dpkg --print-architecture)" in \
      arm64) arch=arm64; sha=${MISE_SHA256_ARM64} ;; \
      amd64) arch=x64; sha=${MISE_SHA256_X64} ;; \
      *) echo "unsupported architecture" >&2; exit 1 ;; \
    esac \
  && curl -fsSLo /usr/local/bin/mise "https://github.com/jdx/mise/releases/download/${MISE_VERSION}/mise-${MISE_VERSION}-linux-${arch}" \
  && echo "${sha}  /usr/local/bin/mise" | sha256sum -c - \
  && chmod 755 /usr/local/bin/mise \
  && mise use -g node@${NODE_VERSION} \
  && mise exec -- npm config set prefix /usr/local \
  && curl -LsSf https://astral.sh/uv/${UV_VERSION}/install.sh | env UV_INSTALL_DIR=/usr/local/bin UV_NO_MODIFY_PATH=1 sh

RUN echo "PATH=\"$PATH\"" > /etc/environment
