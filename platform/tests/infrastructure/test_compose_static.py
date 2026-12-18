# This file is part of Prometheus
# https://inl.gov/super-intelligence/prometheus/
#
# Copyright 2026 Battelle Energy Alliance, LLC
# All rights reserved, see NOTICE.txt for full restrictions
# https://github.com/idaholab/prometheus_core/blob/main/NOTICE.txt
#
# Licensed under the MIT License, please see LICENSE for details
# https://github.com/idaholab/prometheus_core/blob/main/LICENSE
#
# SPDX-License-Identifier: MIT

"""Static validation of docker-compose.yml structure and service definitions."""

import re

import yaml

SPECIALIST_AGENTS = {
    "artifact-debug-agent",
    "corrosion-agent",
    "data-agent",
    "osti-research-agent",
    "radiation-agent",
    "synthesis-agent",
    "thermal-agent",
}


def test_compose_file_is_valid_yaml(compose_data):
    """docker-compose.yml parses without error and is a dict."""
    assert isinstance(compose_data, dict)


def test_compose_has_services_key(compose_data):
    assert "services" in compose_data


def test_infrastructure_services_defined(compose_data, infrastructure_services):
    """All five infrastructure services exist under 'services'."""
    defined = set(compose_data["services"].keys())
    assert infrastructure_services.issubset(defined), f"Missing services: {infrastructure_services - defined}"


def test_no_specialist_agents_in_base_compose(compose_data):
    """Specialist agents should only appear in docker-compose.agents.yml."""
    defined = set(compose_data["services"].keys())
    overlap = defined & SPECIALIST_AGENTS
    assert not overlap, f"Specialist agents in base compose: {overlap}"


def test_each_service_has_image_or_build(compose_data, infrastructure_services):
    for svc_name in infrastructure_services:
        svc = compose_data["services"][svc_name]
        assert "image" in svc or "build" in svc, f"Service '{svc_name}' has neither 'image' nor 'build'"


def _image_tag(svc):
    """The service's image without its @sha256 digest."""
    return svc["image"].split("@")[0]


def test_postgres_image_version(compose_data):
    tag = _image_tag(compose_data["services"]["admin-db"])
    assert re.fullmatch(r"postgres:\d+\.\d+-alpine", tag), tag


def test_redis_service_uses_valkey_bundle(compose_data):
    svc = compose_data["services"]["redis"]
    tag = _image_tag(svc)
    assert re.fullmatch(r"valkey/valkey-bundle:\d+\.\d+\.\d+", tag), tag
    assert svc["command"][:1] == ["valkey-server"]


def test_client_agent_receives_selectable_llm_configuration(compose_data):
    common_env = compose_data["x-common-env"]
    assert common_env["REGISTRY_URL"] == "${REGISTRY_URL:-http://backend:8000}"
    assert "LLM_DEFAULT_MODEL" not in common_env
    assert "LLM_API_KEY" not in common_env
    assert "MODEL_NAME" not in common_env

    client_env = compose_data["services"]["client-agent"]["environment"]
    assert client_env["LLM_CONFIG_PROFILE"] == "${LLM_CONFIG_PROFILE:?set LLM_CONFIG_PROFILE in .env}"
    assert client_env["LLM_CONFIG_FILE"] == "${LLM_CONFIG_FILE:-}"
    for key in ("LLM_API_KEY", "EMBEDDING_API_KEY"):
        assert client_env[key] == f"${{{key}:-}}"


def test_client_agent_context_compaction_is_off_unless_env_turns_it_on(compose_data, env_example_path):
    client_env = compose_data["services"]["client-agent"]["environment"]
    assert client_env["ORCHESTRATOR_COMPACTION"] == "${ORCHESTRATOR_COMPACTION:-false}"
    # Documented, and commented out so a fresh .env keeps the default.
    assert "\n#ORCHESTRATOR_COMPACTION=false\n" in env_example_path.read_text()


def test_client_agent_compaction_threshold_is_the_windows_share_unless_env_sets_tokens(compose_data, env_example_path):
    client_env = compose_data["services"]["client-agent"]["environment"]
    # Empty means "not set": the stack names no number of tokens, and the loop uses its default.
    assert client_env["ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS"] == "${ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS:-}"
    assert "\n#ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS=\n" in env_example_path.read_text()


def test_client_agent_port_is_published_only_by_system_test_override(
    compose_data,
    project_root,
):
    assert "ports" not in compose_data["services"]["client-agent"]

    override_path = project_root / "docker-compose.system-test.yml"
    override = yaml.safe_load(override_path.read_text(encoding="utf-8"))
    assert override["services"]["client-agent"]["ports"] == [
        "${PUBLISH_ADDR:+${PUBLISH_ADDR}:}${CLIENT_AGENT_PORT:-8001}:8000"
    ]


def test_system_test_target_does_not_start_or_reconfigure_docker(project_root):
    makefile = (project_root / "Makefile").read_text(encoding="utf-8")
    recipe = makefile.split("test-system:", 1)[1].split("\n\n", 1)[0]
    assert "docker" not in recipe.lower()
    assert "pytest -m system system" in recipe


def test_restart_policies(compose_data, infrastructure_services):
    for svc_name in infrastructure_services:
        svc = compose_data["services"][svc_name]
        assert svc.get("restart") == "unless-stopped", (
            f"Service '{svc_name}' restart policy is '{svc.get('restart')}', expected 'unless-stopped'"
        )


def test_compose_has_networks_section(compose_data):
    assert "networks" in compose_data


def test_compose_has_volumes_section(compose_data):
    volumes = compose_data.get("volumes", {})
    assert "valkey-data" in volumes, "Missing 'valkey-data' named volume"
    assert "admin-db-data" in volumes, "Missing 'admin-db-data' named volume"


def test_no_litellm_services(compose_data):
    """The backend hosts the agent registry and gateway; LiteLLM is gone from the platform."""
    leftovers = [name for name in compose_data["services"] if "litellm" in name]
    assert not leftovers, f"LiteLLM services remain: {leftovers}"
    assert not [v for v in compose_data.get("volumes", {}) if "litellm" in v]


def test_every_agent_sets_external_agent_url(project_root, compose_data):
    """Each agent registers http://<service-name>:8000, not a hostname-derived URL.

    PrometheusAgent's hostname fallback only works under Compose (hostname ==
    service name); on Kubernetes the hostname is the pod name, which isn't routable.
    """
    services = {"client-agent": compose_data["services"]["client-agent"]}
    for path in project_root.glob("agents/**/docker-compose.yml"):
        services.update(yaml.safe_load(path.read_text())["services"])

    wrong = {
        name: svc.get("environment", {}).get("EXTERNAL_AGENT_URL")
        for name, svc in services.items()
        if svc.get("environment", {}).get("EXTERNAL_AGENT_URL") != f"http://{name}:8000"
    }
    assert not wrong, f"EXTERNAL_AGENT_URL missing or not http://<service>:8000: {wrong}"


# Services that reach Valkey but never register artifacts.
_VALKEY_WITHOUT_ARTIFACTS = {"redis"}
_KEEP_CATALOGS = {"0", "${ARTIFACT_REGISTRY_TTL_SECONDS:-0}"}


def _environment(service: dict) -> dict:
    env = service.get("environment") or {}
    if isinstance(env, list):
        env = dict(item.split("=", 1) for item in env)
    return env


def test_every_artifact_registering_service_keeps_catalogs(project_root):
    """Artifact catalogs never expire, like the conversations they belong to.

    ArtifactRegistry defaults to a 7-day TTL; a reopened conversation older than that
    would render with no artifacts. Every service with Valkey access may register, in
    any compose file, so each one must resolve (after ``<<: *common-env`` merges) to a
    TTL of 0.
    """
    services = {}
    paths = [*project_root.glob("docker-compose*.yml"), *project_root.glob("agents/**/docker-compose.yml")]
    for path in paths:
        for name, svc in (yaml.safe_load(path.read_text()).get("services") or {}).items():
            services[f"{path.relative_to(project_root)}:{name}"] = svc

    with_valkey = {
        key: _environment(svc)
        for key, svc in services.items()
        if "REDIS_URL" in _environment(svc) and key.rsplit(":", 1)[1] not in _VALKEY_WITHOUT_ARTIFACTS
    }
    for required in ("docker-compose.yml:client-agent", "docker-compose.yml:backend"):
        assert required in with_valkey, f"{required} no longer sets REDIS_URL; update this test"

    wrong = {
        key: env.get("ARTIFACT_REGISTRY_TTL_SECONDS")
        for key, env in with_valkey.items()
        if env.get("ARTIFACT_REGISTRY_TTL_SECONDS") not in _KEEP_CATALOGS
    }
    assert not wrong, f"ARTIFACT_REGISTRY_TTL_SECONDS missing or not 0: {wrong}"
