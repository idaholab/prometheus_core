# syntax=docker/dockerfile:1
ARG PROMETHEUS_API_BASE_IMAGE_REPO
ARG PROMETHEUS_API_BASE_IMAGE_HASH
FROM ${PROMETHEUS_API_BASE_IMAGE_REPO}:${PROMETHEUS_API_BASE_IMAGE_HASH}

WORKDIR /app

ENV UV_PROJECT_ENVIRONMENT="/usr/local" \
    UV_LINK_MODE=copy

RUN --mount=type=cache,id=prometheus-uv-cache,target=/root/.cache/uv,sharing=locked \
    --mount=type=bind,source=pyproject.toml,target=/app/pyproject.toml \
    --mount=type=bind,source=uv.lock,target=/app/uv.lock \
    uv sync --locked --no-dev --no-install-project --inexact

COPY agent.py /app/agent.py
COPY agent_card.json /app/agent_card.json
# The shared viewer samples (platform/frontend/e2e/samples), from the compose
# build context of that name. Only the ones the stub hands out. A bind mount
# reads a named context the same way the backend reads `sdk`, which hadolint
# accepts; `COPY --from=samples` would be flagged as an unknown stage (DL3022)
RUN --mount=type=bind,from=samples,target=/tmp/samples \
    mkdir -p /app/samples && \
    cp /tmp/samples/part.stl /tmp/samples/model.ifc /tmp/samples/diagram.mmd /tmp/samples/results.json \
       /tmp/samples/report.html /app/samples/
# The client-agent's golden workflow template (platform/agents/client-agent/tests/golden),
# from the compose build context of that name, served as the stub's one template
RUN --mount=type=bind,from=golden,target=/tmp/golden \
    mkdir -p /app/workflows && \
    cp /tmp/golden/comprehensive_material_analysis.template.json /app/workflows/
ENV WORKFLOWS_FILE=/app/workflows/comprehensive_material_analysis.template.json

# 8000: A2A (bearer auth). 8100: the sample files, for the backend to download
EXPOSE 8000 8100

CMD ["python", "agent.py"]
