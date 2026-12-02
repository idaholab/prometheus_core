# syntax=docker/dockerfile:1
# The base image bundles Python 3.12, prometheus_api, and all agent
# infrastructure (a2a, starlette, uvicorn).  Its hash is pinned in the
# platform's Makefile / your .env and passed in as a build argument — you never
# edit the FROM line directly; you change PROMETHEUS_API_BASE_IMAGE_HASH.
ARG PROMETHEUS_API_BASE_IMAGE_REPO=ghcr.io/idaholab/prometheus_core/prometheus_sdk-devel
ARG PROMETHEUS_API_BASE_IMAGE_HASH

# Requires uv.lock. The install step below mounts it from this stage, so it
# never lands in the final image. Unlike a bind mount of the file, COPY with a
# glob lets a missing uv.lock reach this readable error.
FROM ${PROMETHEUS_API_BASE_IMAGE_REPO}:${PROMETHEUS_API_BASE_IMAGE_HASH} AS lockfile
COPY uv.lock* /lock/
RUN [ -f /lock/uv.lock ] || { \
        echo "ERROR: uv.lock not found. Run 'uv sync' in this agent's directory, commit uv.lock, and rebuild." >&2; \
        exit 1; }

FROM ${PROMETHEUS_API_BASE_IMAGE_REPO}:${PROMETHEUS_API_BASE_IMAGE_HASH}

# Accept corporate proxy settings as build arguments (optional).
ARG HTTP_PROXY
ARG HTTPS_PROXY
ARG NO_PROXY
ENV HTTP_PROXY=${HTTP_PROXY} \
    HTTPS_PROXY=${HTTPS_PROXY} \
    NO_PROXY=${NO_PROXY}

WORKDIR /app

# Install only claude-agent-sdk, at the version and hashes in uv.lock, without
# its dependencies: those (anyio, jsonschema, mcp, sniffio) already ship in the
# base image, and a full `uv sync` would upgrade packages prometheus_api was
# built against. `uv pip check` then fails the build if the base image ever
# stops satisfying the SDK's requirements. The cache mount speeds up repeated
# builds on the same host.
RUN --mount=type=cache,id=prometheus-uv-cache,target=/root/.cache/uv,sharing=locked \
    --mount=type=bind,source=pyproject.toml,target=/build/pyproject.toml \
    --mount=type=bind,from=lockfile,source=/lock/uv.lock,target=/build/uv.lock \
    cd /build \
    && uv export --locked --no-dev --no-emit-project --format requirements.txt \
        | awk '/^claude-agent-sdk==/{keep=1} keep{print} keep && !/\\$/{exit}' > /tmp/sdk.txt \
    && uv pip install --system --no-deps --require-hashes -r /tmp/sdk.txt \
    && uv pip check --system \
    && rm /tmp/sdk.txt

# Claude Code runs as this unprivileged user (CODE_AGENT_RUN_AS): it refuses
# full autonomy as root, and it must not read this process's secrets from
# /proc. Workspaces live in a volume the agent hands to that user per task.
RUN useradd --create-home --uid 10001 --shell /bin/bash coder \
    && mkdir -p /workspaces && chmod 0711 /workspaces
ENV CODE_AGENT_RUN_AS=coder \
    CODE_AGENT_WORKSPACE_ROOT=/workspaces

# Copy agent source last so code changes don't invalidate the dependency cache.
COPY agent.py claude_endpoint.py claude_runner.py workspace.py git-excludes /app/
COPY --chmod=0755 cli_launcher.py /app/cli_launcher.py
COPY agent_card.json /app/agent_card.json
COPY prompts /app/prompts
COPY workflows /app/workflows

# Port is configured via the AGENT_PORT environment variable (default 8000).
EXPOSE ${AGENT_PORT}

CMD ["python", "agent.py"]
