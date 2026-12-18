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

"""Static checks of the Helm chart's rendered output, the counterpart of test_compose_static.py.

Renders ``infrastructure/helm/prometheus`` with ``helm template`` (as make cluster-deploy
does: values-dev.yaml plus every agent's helm-values.yaml, with every agent enabled) and
checks that the chart deploys what Compose does: the same services under the same names,
the same pinned images, and the environment each service needs. Needs helm: a run that
selects these tests stops without it (conftest.py).

The agents checked are the ones that ship a helm-values.yaml. An agent without one is
simply not deployed to the cluster; that is not an error, so adding an agent with only a
Dockerfile and a compose file keeps CI green.
"""

import json
import subprocess
from pathlib import Path

import pytest
import yaml

PLATFORM = Path(__file__).resolve().parent.parent.parent

INFRASTRUCTURE = {"admin-db", "redis", "backend", "client-agent", "frontend"}

# The chart has no default image tag, so every render sets one, as make cluster-deploy does
TAG = "20261021-abc1234"


def _discover_agents() -> dict[str, Path]:
    """Each agent a helm-values.yaml defines, by name, mapped to that file's directory."""
    agents: dict[str, Path] = {}
    for values in sorted((PLATFORM / "agents").glob("**/helm-values.yaml")):
        for name in (yaml.safe_load(values.read_text()) or {}).get("agents") or {}:
            agents[name] = values.parent
    return agents


# Agent name (its Deployment and Service name, and the name it registers with the backend
# registry under) -> its directory
AGENTS = _discover_agents()

# The agents that also run under Compose, where the compose service has the same name.
# Only these can be compared with Compose.
COMPOSE_AGENTS = {
    name: directory / "docker-compose.yml"
    for name, directory in AGENTS.items()
    if (directory / "docker-compose.yml").is_file()
    and name in (yaml.safe_load((directory / "docker-compose.yml").read_text()).get("services") or {})
}

# Variables Compose sets that the chart deliberately handles another way
CHART_HANDLES_OTHERWISE = {
    # Build-time proxy settings; Compose passes them to builds, not to running agents
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
}


@pytest.fixture(scope="session")
def chart_path(project_root: Path) -> Path:
    return project_root.parent / "infrastructure" / "helm" / "prometheus"


def _render(project_root: Path, chart: Path, *args: str) -> list[dict]:
    agent_values = sorted((project_root / "agents").glob("**/helm-values.yaml"))
    cmd = ["helm", "template", "prometheus", str(chart), "-f", str(chart / "values-dev.yaml")]
    cmd += ["--set", f"global.image.tag={TAG}"]
    for path in agent_values:
        cmd += ["-f", str(path)]
    cmd += ["-f", str(chart / "values-debug.yaml")]
    # Every agent, including the ones that ship disabled
    for name in AGENTS:
        cmd += ["--set", f"agents.{name}.enabled=true"]
    cmd += [*args]
    out = subprocess.run(cmd, check=True, capture_output=True, text=True).stdout
    return [doc for doc in yaml.safe_load_all(out) if doc]


@pytest.fixture(scope="session")
def rendered(project_root: Path, chart_path: Path) -> list[dict]:
    return _render(project_root, chart_path)


def _objects(rendered: list[dict], kind: str) -> dict[str, dict]:
    return {o["metadata"]["name"]: o for o in rendered if o["kind"] == kind}


def _workloads(rendered: list[dict]) -> dict[str, dict]:
    return {**_objects(rendered, "Deployment"), **_objects(rendered, "StatefulSet")}


def _container(workload: dict) -> dict:
    return workload["spec"]["template"]["spec"]["containers"][0]


def _env_names(rendered: list[dict], workload: dict) -> set[str]:
    """Every variable a container gets: env, and the keys of each envFrom ConfigMap.

    envFrom Secrets come from .env at deploy time, so they count as providing every
    variable .env.example lists.
    """
    container = _container(workload)
    names = {e["name"] for e in container.get("env", [])}
    configmaps = _objects(rendered, "ConfigMap")
    for source in container.get("envFrom", []):
        if "configMapRef" in source:
            names |= set(configmaps[source["configMapRef"]["name"]]["data"])
        if "secretRef" in source:
            names.add(f"secret:{source['secretRef']['name']}")
    return names


def _compose_env(compose_file: Path, service: str) -> set[str]:
    data = yaml.safe_load(compose_file.read_text())
    env = data["services"][service].get("environment", {})
    keys = env if isinstance(env, dict) else [item.split("=", 1)[0] for item in env]
    return set(keys)


def test_infrastructure_services_rendered(rendered):
    services = set(_objects(rendered, "Service"))
    assert INFRASTRUCTURE <= services, f"Missing services: {INFRASTRUCTURE - services}"


def test_agents_are_found():
    """Guards the discovery itself: the in-repo agents ship helm-values.yaml files."""
    assert AGENTS, "no helm-values.yaml found under agents/"


def test_every_agent_renders(rendered):
    """Each agent a helm-values.yaml defines renders a Deployment and Service of its name."""
    deployments = set(_objects(rendered, "Deployment"))
    services = set(_objects(rendered, "Service"))
    assert set(AGENTS) <= deployments, f"Agents not rendered: {set(AGENTS) - deployments}"
    assert set(AGENTS) <= services, f"Agents without a Service: {set(AGENTS) - services}"


@pytest.mark.parametrize("name", sorted(n for n, d in AGENTS.items() if d.parent.name in ("debug-agents", "optional")))
def test_debug_and_optional_agents_ship_disabled(name):
    """Like Compose's DEBUG_AGENTS and OPTIONAL_AGENTS, these run only when asked for."""
    values = yaml.safe_load((AGENTS[name] / "helm-values.yaml").read_text())
    assert values["agents"][name]["enabled"] is False


def test_values_debug_turns_on_every_debug_agent(chart_path):
    """values-debug.yaml, the cluster's DEBUG_AGENTS=true, names each agent under debug-agents/ and no other.

    It lists them by hand, so a new debug agent missing from it was built by Tilt
    but never deployed.
    """
    debug = {name for name, directory in AGENTS.items() if directory.parent.name == "debug-agents"}
    listed = yaml.safe_load((chart_path / "values-debug.yaml").read_text())["agents"]
    assert set(listed) == debug, (
        f"values-debug.yaml should turn on exactly the agents under agents/debug-agents/: "
        f"missing {sorted(debug - set(listed))}, extra {sorted(set(listed) - debug)}"
    )
    assert all(agent == {"enabled": True} for agent in listed.values())


def test_pinned_third_party_images(rendered, compose_data):
    workloads = _workloads(rendered)
    for name in ("admin-db", "redis"):
        # Both pin the tag and the digest (image:tag@sha256:...), so a bump that updates
        # one and not the other fails here
        compose_image = compose_data["services"][name]["image"]
        image = _container(workloads[name])["image"]
        assert image.endswith("/" + compose_image.split("/", 1)[-1]), f"{name}: chart {image}, compose {compose_image}"


def test_first_party_images_share_one_tag(project_root, chart_path):
    docs = _render(project_root, chart_path, "--set", "global.image.tag=20261217-def5678")
    first_party = {
        name: _container(w)["image"]
        for name, w in _workloads(docs).items()
        if name in {"backend", "client-agent", "frontend"} | set(AGENTS)
    }
    for name, image in first_party.items():
        assert image.startswith("ghcr.io/idaholab/prometheus_core/prometheus_"), f"{name}: {image}"
        assert image.endswith("-devel:20261217-def5678"), f"{name}: {image}"


def test_no_image_tag_fails_the_render(project_root, chart_path):
    """With no tag the chart can't know which published images exist, so it refuses to guess."""
    with pytest.raises(subprocess.CalledProcessError) as err:
        _render(project_root, chart_path, "--set", "global.image.tag=")
    assert "No tag for image prometheus_" in err.value.stderr and "global.image.tag" in err.value.stderr


def test_a_component_tag_is_enough_for_that_component(project_root, chart_path):
    """A component's own image.tag wins over global.image.tag and needs no global one."""
    docs = _render(project_root, chart_path, "--set", "backend.image.tag=20261217-def5678")
    assert _container(_objects(docs, "Deployment")["backend"])["image"].endswith(":20261217-def5678")


@pytest.mark.parametrize("agent", sorted(COMPOSE_AGENTS))
def test_agent_gets_compose_env(rendered, project_root, env_example_path, agent):
    """Each agent gets every variable its compose service sets.

    A variable counts when the chart sets it (env or the common ConfigMap), or when the
    pod reads the shared Secret and the variable is one .env can hold: listed in
    .env.example, or one of the optional keys Compose defaults to empty.
    """
    workload = _objects(rendered, "Deployment")[agent]
    have = _env_names(rendered, workload)
    in_env_file = set()
    if "secret:prometheus-env" in have:
        for line in env_example_path.read_text().splitlines():
            name = line.lstrip("# ").split("=", 1)[0]
            if name.isupper() and "=" in line:
                in_env_file.add(name)
        in_env_file |= {
            "AGENT_SECRET",
            "REDIS_PASSWORD",
            "LITELLM_MASTER_KEY",
        }  # the latter is AGENT_SECRET under another name
        in_env_file |= {
            k for k in _compose_env(project_root / "docker-compose.yml", "backend") if k.startswith("DEEPLYNX_")
        }
        in_env_file.add("USER_IDENTITY_PUBLIC_KEY")
    compose_env = _compose_env(COMPOSE_AGENTS[agent], agent)
    missing = compose_env - have - in_env_file - CHART_HANDLES_OTHERWISE
    assert not missing, f"{agent} lacks {sorted(missing)}"
    assert {"REGISTRY_URL", "REDIS_URL", "JWKS_URL", "AGENT_PORT", "EXTERNAL_AGENT_URL"} <= have


@pytest.mark.parametrize("name", ["client-agent", *sorted(AGENTS)])
def test_agents_register_their_service_name(rendered, name):
    env = {e["name"]: e.get("value") for e in _container(_objects(rendered, "Deployment")[name])["env"]}
    assert env["EXTERNAL_AGENT_URL"] == f"http://{name}:8000"
    assert env["REGISTRY_URL"] == "http://backend:8000"


def test_compose_common_env_reaches_every_agent(rendered, compose_data):
    """Non-secret x-common-env keys come from the common ConfigMap or fixed URLs."""
    common = _objects(rendered, "ConfigMap")["prometheus-common"]["data"]
    fixed = {"REGISTRY_URL", "REDIS_URL", "JWKS_URL"}
    secrets_from_env = {
        "AGENT_SECRET",
        "REDIS_PASSWORD",
        "DEEPLYNX_KEY",
        "DEEPLYNX_SECRET",
        "DEEPLYNX_JWT_TOKEN",
        "DEEPLYNX_ORG_ID",
        "DEEPLYNX_PROJECT_ID",
        "DEEPLYNX_DATA_SOURCE_ID",
        "LITELLM_MASTER_KEY",  # AGENT_SECRET under the name the SDK reads
        "USER_IDENTITY_PUBLIC_KEY",
    }
    missing = set(compose_data["x-common-env"]) - set(common) - fixed - secrets_from_env
    assert not missing, f"x-common-env keys the chart doesn't set: {sorted(missing)}"


def test_backend_env(rendered, compose_data):
    have = _env_names(rendered, _objects(rendered, "Deployment")["backend"])
    compose_env = set(compose_data["services"]["backend"]["environment"]) - set(compose_data["x-common-env"])
    assert compose_env <= have, f"backend lacks {sorted(compose_env - have)}"


def test_private_keys_stay_off_the_agents(rendered):
    """Only the backend gets the signing and admin-plane keys, as in Compose."""
    private = {"BACKEND_JWT_SECRET", "USER_IDENTITY_PRIVATE_KEY", "ADMIN_DB_ENCRYPTION_KEY", "ADMIN_DB_PASSWORD"}
    for name, workload in _objects(rendered, "Deployment").items():
        if name == "backend":
            continue
        env = {e["name"] for e in _container(workload).get("env", [])}
        sources = [s.get("secretRef", {}).get("name") for s in _container(workload).get("envFrom", [])]
        assert not env & private, f"{name} gets {env & private}"
        assert "prometheus-env-private" not in sources, f"{name} reads the private Secret"


def test_probes(rendered):
    deployments = _objects(rendered, "Deployment")
    expected = {"backend": ("/healthz", "/readyz"), "frontend": ("/healthz", "/healthz")}
    for name in ["client-agent", *AGENTS]:
        expected[name] = ("/healthz", "/healthz")
    for name, (liveness, readiness) in expected.items():
        container = _container(deployments[name])
        assert container["livenessProbe"]["httpGet"]["path"] == liveness, name
        assert container["readinessProbe"]["httpGet"]["path"] == readiness, name
        assert "startupProbe" in container, name


def test_frontend_dev_mode_runs_vite_behind_the_same_service(project_root, chart_path):
    docs = _render(project_root, chart_path, "--set", "frontend.dev=true")
    container = _container(_objects(docs, "Deployment")["frontend"])
    assert container["ports"][0]["containerPort"] == 5150
    assert container["readinessProbe"]["httpGet"]["path"] == "/"
    env = {e["name"]: e.get("value") for e in container["env"]}
    assert env == {"VITE_BACKEND_URL": "http://backend:8000"}
    # The ingress keeps pointing at the Service's port 8080
    assert _objects(docs, "Service")["frontend"]["spec"]["ports"][0]["port"] == 8080


def test_backend_memory_limit_matches_compose(rendered):
    limits = _container(_objects(rendered, "Deployment")["backend"])["resources"]["limits"]
    assert limits["memory"] == "4Gi"


def test_the_local_backend_asks_for_less_memory_than_its_limit(rendered, chart_path):
    """With no request the request is the 4Gi limit, and a rolling update on a small k3d
    node needs twice that, so values-dev.yaml asks for less. The default keeps the limit
    as the request."""
    resources = _container(_objects(rendered, "Deployment")["backend"])["resources"]
    assert resources == {"requests": {"memory": "512Mi"}, "limits": {"memory": "4Gi"}}

    cmd = ["helm", "template", "prometheus", str(chart_path), "--set", f"global.image.tag={TAG}"]
    out = subprocess.run(cmd, check=True, capture_output=True, text=True).stdout
    default = _objects([d for d in yaml.safe_load_all(out) if d], "Deployment")["backend"]
    assert _container(default)["resources"] == {"limits": {"memory": "4Gi"}}


def test_ingress_routes_api_to_backend(rendered):
    paths = {
        p["path"]: p["backend"]["service"]["name"]
        for rule in _objects(rendered, "Ingress")["prometheus"]["spec"]["rules"]
        for p in rule["http"]["paths"]
    }
    assert paths == {"/api": "backend", "/": "frontend"}


def test_datastores_persist(rendered):
    for name in ("admin-db", "redis"):
        claims = _objects(rendered, "StatefulSet")[name]["spec"]["volumeClaimTemplates"]
        assert claims, f"{name} has no volume claim"


def _pgdata(docs: list[dict]) -> str:
    admin_db = _objects(docs, "StatefulSet")["admin-db"]
    env = {e["name"]: e.get("value") for e in _container(admin_db)["env"]}
    [data] = [m["mountPath"] for m in _container(admin_db)["volumeMounts"] if m["name"] == "data"]
    assert env["PGDATA"].startswith(data + "/"), "PGDATA must be on the volume"
    return env["PGDATA"]


@pytest.mark.parametrize(
    "tag, pgdata",
    [
        # 18's own default, so an existing install keeps its data where it is
        ("18.7-alpine", "/var/lib/postgresql/18/docker"),
        # Not the image's /var/lib/postgresql/data, which it declares as a VOLUME of its own
        ("16.4-alpine", "/var/lib/postgresql/16/docker"),
        ("17", "/var/lib/postgresql/17/docker"),
    ],
)
def test_postgres_keeps_its_data_on_the_volume_for_every_major_version(project_root, chart_path, tag, pgdata):
    """Before 18 the image's PGDATA is under a VOLUME it declares, which hides the PVC there."""
    docs = _render(
        project_root, chart_path, "--set-string", f"postgres.image.tag={tag}", "--set", "postgres.image.digest="
    )
    assert _pgdata(docs) == pgdata
    assert not pgdata.startswith("/var/lib/postgresql/data")


def test_a_postgres_tag_without_a_version_needs_the_major_version(project_root, chart_path):
    args = ["--set", "postgres.image.tag=latest", "--set", "postgres.image.digest="]
    with pytest.raises(subprocess.CalledProcessError) as error:
        _render(project_root, chart_path, *args)
    assert 'postgres.image.tag "latest"' in error.value.stderr and "set postgres.majorVersion" in error.value.stderr
    assert _pgdata(_render(project_root, chart_path, *args, "--set", "postgres.majorVersion=17")) == (
        "/var/lib/postgresql/17/docker"
    )


# ---------------------------------------------------------------------------
# Secrets modes, external datastores and the per-component options
# ---------------------------------------------------------------------------

SECRETS = {"prometheus-env", "prometheus-env-private"}


def _secret_refs(rendered: list[dict]) -> set[str]:
    """Names of every Secret a workload reads, by envFrom or secretKeyRef."""
    names: set[str] = set()
    for workload in _workloads(rendered).values():
        for container in workload["spec"]["template"]["spec"]["containers"]:
            for env in container.get("env", []):
                ref = env.get("valueFrom", {}).get("secretKeyRef")
                if ref:
                    names.add(ref["name"])
            for source in container.get("envFrom", []):
                if "secretRef" in source:
                    names.add(source["secretRef"]["name"])
    return names


def test_env_mode_creates_no_secret_and_pods_read_the_synced_ones(rendered):
    """The default: sync-env-secrets.sh makes the Secrets, so the chart renders none."""
    assert not _objects(rendered, "Secret")
    assert _secret_refs(rendered) == SECRETS


# The least generated mode renders with: the DeepLynx settings every agent needs
GENERATED_VALUES = [
    "secrets.mode=generated",
    "secrets.values.deeplynxJwtToken=token",
    "config.deeplynx.orgId=org",
    "config.deeplynx.projectId=project",
]
GENERATED = tuple(a for value in GENERATED_VALUES for a in ("--set", value))


def test_generated_mode_makes_the_secrets_pods_read(project_root, chart_path):
    docs = _render(project_root, chart_path, *GENERATED)
    secrets = _objects(docs, "Secret")
    assert set(secrets) == SECRETS == _secret_refs(docs)
    shared, private = secrets["prometheus-env"]["data"], secrets["prometheus-env-private"]["data"]
    # The same split sync-env-secrets.sh makes: backend-only keys never reach the agents
    assert {"AGENT_SECRET", "REDIS_PASSWORD"} <= set(shared)
    assert {"BACKEND_JWT_SECRET", "ADMIN_DB_ENCRYPTION_KEY", "ADMIN_DB_PASSWORD"} <= set(private)
    assert not set(shared) & set(private)


def test_generated_mode_leaves_optional_keys_out_until_set(project_root, chart_path):
    """An optional key that is set appears in the pod, and one that is not stays unset, as in Compose."""
    docs = _render(project_root, chart_path, *GENERATED, "--set", "secrets.values.llmApiKey=k")
    shared = _objects(docs, "Secret")["prometheus-env"]["data"]
    assert "LLM_API_KEY" in shared
    assert not {"DEEPLYNX_KEY", "EMBEDDING_API_KEY", "USER_IDENTITY_PRIVATE_KEY"} & set(shared)


def test_generated_admin_db_encryption_key_is_a_fernet_key(project_root, chart_path):
    import base64

    docs = _render(project_root, chart_path, *GENERATED)
    key = base64.b64decode(_objects(docs, "Secret")["prometheus-env-private"]["data"]["ADMIN_DB_ENCRYPTION_KEY"])
    assert len(base64.urlsafe_b64decode(key)) == 32


def test_generated_secrets_are_kept_on_uninstall_unless_asked_not_to(project_root, chart_path):
    """Postgres keeps its first password in its volume, which outlives the release."""
    kept = _objects(_render(project_root, chart_path, *GENERATED), "Secret")
    assert all(s["metadata"]["annotations"]["helm.sh/resource-policy"] == "keep" for s in kept.values())
    gone = _render(project_root, chart_path, *GENERATED, "--set", "secrets.keepOnUninstall=false")
    assert all("annotations" not in s["metadata"] for s in _objects(gone, "Secret").values())


DEEPLYNX_CREDENTIALS = "set secrets.values.deeplynxJwtToken, or secrets.values.deeplynxKey and deeplynxSecret"


@pytest.mark.parametrize(
    "values, problems",
    [
        ([], [DEEPLYNX_CREDENTIALS, "set config.deeplynx.orgId", "set config.deeplynx.projectId"]),
        (
            ["secrets.values.deeplynxKey=k", "config.deeplynx.orgId=org", "config.deeplynx.projectId=project"],
            [DEEPLYNX_CREDENTIALS],
        ),
        (
            ["secrets.values.deeplynxSecret=s", "config.deeplynx.orgId=org", "config.deeplynx.projectId=project"],
            [DEEPLYNX_CREDENTIALS],
        ),
        (
            [
                "secrets.values.deeplynxJwtToken=t",
                "secrets.values.deeplynxKey=k",
                "secrets.values.deeplynxSecret=s",
                "config.deeplynx.orgId=org",
                "config.deeplynx.projectId=project",
            ],
            ["set secrets.values.deeplynxJwtToken or secrets.values.deeplynxKey and deeplynxSecret, not both"],
        ),
        (["secrets.values.deeplynxJwtToken=t", "config.deeplynx.projectId=project"], ["set config.deeplynx.orgId"]),
        (["secrets.values.deeplynxJwtToken=t", "config.deeplynx.orgId=org"], ["set config.deeplynx.projectId"]),
    ],
)
def test_generated_mode_needs_the_deeplynx_settings_agents_start_with(project_root, chart_path, values, problems):
    """Every agent exits at startup without them, so helm install fails instead, naming what's missing.

    The same rule as PrometheusAgent._validate_deeplynx_configuration: a JWT or a key and
    secret, not both, and an org and project.
    """
    args = [a for value in ["secrets.mode=generated", *values] for a in ("--set", value)]
    with pytest.raises(subprocess.CalledProcessError) as error:
        _render(project_root, chart_path, *args)
    message = error.value.stderr.split("DeepLynx settings: ", 1)[1].splitlines()[0]
    assert message == "; ".join(problems)


@pytest.mark.parametrize(
    "credentials",
    [["secrets.values.deeplynxJwtToken=t"], ["secrets.values.deeplynxKey=k", "secrets.values.deeplynxSecret=s"]],
)
def test_generated_mode_takes_either_deeplynx_credential(project_root, chart_path, credentials):
    values = ["secrets.mode=generated", *credentials, "config.deeplynx.orgId=org", "config.deeplynx.projectId=project"]
    docs = _render(project_root, chart_path, *(a for value in values for a in ("--set", value)))
    assert "DEEPLYNX_ORG_ID" in _objects(docs, "ConfigMap")["prometheus-common"]["data"]


def test_generated_mode_without_agents_needs_no_deeplynx_settings(project_root, chart_path):
    cmd = ["helm", "template", "prometheus", str(chart_path), "--set", f"global.image.tag={TAG}"]
    cmd += ["--set", "secrets.mode=generated", "--set", "clientAgent.enabled=false"]
    subprocess.run(cmd, check=True, capture_output=True, text=True)


def test_existing_mode_reads_the_named_secrets_and_creates_none(project_root, chart_path):
    docs = _render(
        project_root,
        chart_path,
        "--set",
        "secrets.mode=existing",
        "--set",
        "secrets.existing.shared=ext-shared",
        "--set",
        "secrets.existing.private=ext-private",
    )
    assert not _objects(docs, "Secret")
    assert _secret_refs(docs) == {"ext-shared", "ext-private"}


def test_existing_mode_without_names_is_rejected(project_root, chart_path):
    with pytest.raises(subprocess.CalledProcessError) as error:
        _render(project_root, chart_path, "--set", "secrets.mode=existing")
    # The schema rejects it before any template runs
    assert "/secrets/existing/shared" in error.value.stderr and "/secrets/existing/private" in error.value.stderr


@pytest.mark.parametrize(
    "args",
    [
        ["secrets.mode=existing", "secrets.existing.shared=ext", "secrets.existing.private=ext"],
        [*GENERATED_VALUES, "secrets.shared=prometheus-env", "secrets.private=prometheus-env"],
    ],
)
def test_one_secret_for_shared_and_private_is_rejected(project_root, chart_path, args):
    """Every agent loads the shared Secret whole, so the private keys would reach them."""
    with pytest.raises(subprocess.CalledProcessError) as error:
        _render(project_root, chart_path, *(a for arg in args for a in ("--set", arg)))
    assert "the shared and private Secrets are both" in error.value.stderr


def test_external_datastores_replace_the_in_chart_ones(project_root, chart_path):
    docs = _render(
        project_root,
        chart_path,
        "--set",
        "adminDb.enabled=false",
        "--set",
        "redis.enabled=false",
        "--set",
        "externalDatabase.host=db.example.com",
        "--set",
        "externalRedis.url=rediss://cache.example.com:6379",
    )
    assert not {"admin-db", "redis"} & set(_workloads(docs))
    env = {e["name"]: e.get("value") for e in _container(_objects(docs, "Deployment")["backend"])["env"]}
    assert env["ADMIN_DATABASE_URL"].endswith("@db.example.com:5432/prometheus")
    assert env["REDIS_URL"] == "rediss://cache.example.com:6379"


@pytest.mark.parametrize(
    ("args", "message"),
    [
        (["adminDb.enabled=false"], "externalDatabase.host"),
        (["redis.enabled=false"], "externalRedis.url"),
    ],
)
def test_a_disabled_datastore_needs_its_connection_details(project_root, chart_path, args, message):
    with pytest.raises(subprocess.CalledProcessError) as error:
        _render(project_root, chart_path, *[a for item in args for a in ("--set", item)])
    assert message in error.value.stderr


def _public_url(docs: list[dict]) -> str:
    env = {e["name"]: e.get("value") for e in _container(_objects(docs, "Deployment")["backend"])["env"]}
    return env["BACKEND_PUBLIC_URL"]


# values-dev.yaml sets backend.publicUrl for k3d; these clear it
NO_PUBLIC_URL = ("--set", "backend.publicUrl=", "--set", "ingress.host=prometheus.example.com")


def test_an_ingress_host_with_tls_is_served_on_https(project_root, chart_path):
    tls = "ingress.tls[0].hosts[0]=prometheus.example.com,ingress.tls[0].secretName=prometheus-tls"
    docs = _render(project_root, chart_path, *NO_PUBLIC_URL, "--set", tls)
    assert _public_url(docs) == "https://prometheus.example.com"


def test_an_ingress_host_without_tls_needs_a_public_url(project_root, chart_path):
    """A host with no tls fails the render instead of becoming http://<host>.

    With TLS ending at a load balancer in front of the ingress, as with an
    ALB, tls is empty. The chart rendered http://, which took Secure off the
    session cookie and sent OIDC providers an http redirect_uri.
    """
    with pytest.raises(subprocess.CalledProcessError) as error:
        _render(project_root, chart_path, *NO_PUBLIC_URL)
    assert "Set backend.publicUrl: https://prometheus.example.com" in error.value.stderr


def test_a_public_url_wins_over_the_ingress_host(project_root, chart_path):
    """TLS at an ALB: no tls entries, and the https:// URL set by hand."""
    docs = _render(
        project_root, chart_path, *NO_PUBLIC_URL, "--set", "backend.publicUrl=https://prometheus.example.com"
    )
    assert _public_url(docs) == "https://prometheus.example.com"


# Agents that set security.runAsNonRoot: false in their helm-values.yaml, and why
ROOT_AGENTS = {"osti-research-agent": "its cache volumes are under /root"}


def _home(workload: dict) -> str | None:
    return next((e["value"] for e in _container(workload).get("env", []) if e["name"] == "HOME"), None)


def test_pod_security_runs_every_deployment_non_root(project_root, chart_path):
    """podSecurity alone makes every Deployment admissible under restricted Pod Security.

    The chart sets the UID, so it doesn't matter that the SDK base image (client-agent and
    agents) has no USER. Those get HOME=/tmp, as the UID has no home directory and / is
    read-only. Only the agents in ROOT_AGENTS opt out.
    """
    assert set(ROOT_AGENTS) <= set(AGENTS)
    docs = _render(project_root, chart_path, "--set", "podSecurity.enabled=true")
    deployments = _objects(docs, "Deployment")
    uids = {"frontend": 101}
    for name, deployment in deployments.items():
        pod = deployment["spec"]["template"]["spec"]["securityContext"]
        container = _container(deployment)["securityContext"]
        if name in ROOT_AGENTS:
            assert "runAsNonRoot" not in pod, name
            assert container["readOnlyRootFilesystem"] is False, name
            assert _home(deployment) is None, name
            continue
        assert pod["runAsNonRoot"] is True and pod["runAsUser"] == uids.get(name, 10001), name
        assert container["readOnlyRootFilesystem"] is True, name
    for name in ["client-agent", *AGENTS]:
        if name not in ROOT_AGENTS:
            assert _home(deployments[name]) == "/tmp", name


def test_agents_keep_their_images_home_without_pod_security(rendered):
    for name in ["client-agent", *AGENTS]:
        assert _home(_objects(rendered, "Deployment")[name]) is None, name


def test_every_read_only_container_has_a_writable_tmp(project_root, chart_path):
    """A read-only root needs a volume on /tmp: nginx writes its pid there, Python its temp files.

    Only the long-running containers: the init containers just wait on a port or copy a
    file into their own emptyDir.
    """
    docs = _render(project_root, chart_path, "--set", "podSecurity.enabled=true")
    read_only = []
    for name, workload in _workloads(docs).items():
        pod = workload["spec"]["template"]["spec"]
        emptydirs = {v["name"] for v in pod.get("volumes", []) if "emptyDir" in v}
        for container in pod["containers"]:
            if not container.get("securityContext", {}).get("readOnlyRootFilesystem"):
                continue
            read_only.append(name)
            mounts = {m["mountPath"]: m["name"] for m in container.get("volumeMounts", [])}
            assert mounts.get("/tmp") in emptydirs, f"{name}/{container['name']} has a read-only root and no /tmp"
    assert {"backend", "frontend", "admin-db", "redis"} <= set(read_only)


def test_pod_security_runs_the_datastores_as_their_images_users(project_root, chart_path):
    """Restricted Pod Security admits the datastores only with a non-root user and dropped capabilities.

    postgres alpine's postgres user is UID 70 and valkey-bundle's valkey user is 999; fsGroup
    follows, so the volume is theirs to write.
    """
    docs = _render(project_root, chart_path, "--set", "podSecurity.enabled=true")
    statefulsets = _objects(docs, "StatefulSet")
    for name, uid in [("admin-db", 70), ("redis", 999)]:
        pod = statefulsets[name]["spec"]["template"]["spec"]
        assert pod["securityContext"] == {
            "runAsNonRoot": True,
            "runAsUser": uid,
            "runAsGroup": uid,
            "fsGroup": uid,
            "seccompProfile": {"type": "RuntimeDefault"},
        }, name
        assert _container(statefulsets[name])["securityContext"] == {
            "allowPrivilegeEscalation": False,
            "readOnlyRootFilesystem": True,
            "capabilities": {"drop": ["ALL"]},
        }, name

    # Postgres also writes its socket and lock file outside its data volume
    pod = statefulsets["admin-db"]["spec"]["template"]["spec"]
    emptydirs = {v["name"] for v in pod["volumes"] if "emptyDir" in v}
    mounts = {m["mountPath"]: m["name"] for m in _container(statefulsets["admin-db"])["volumeMounts"]}
    assert mounts.get("/var/run/postgresql") in emptydirs


def test_a_datastore_user_can_be_changed_for_another_image(project_root, chart_path):
    """The UIDs are the default images' own; a different image may need its own."""
    docs = _render(
        project_root, chart_path, "--set", "podSecurity.enabled=true", "--set", "adminDb.security.runAsUser=999"
    )
    pod = _objects(docs, "StatefulSet")["admin-db"]["spec"]["template"]["spec"]
    assert pod["securityContext"]["runAsUser"] == 999


CA_BUNDLE = "/ca-bundle/ca-bundle.pem"


def _ca_wiring(workload: dict) -> dict:
    """What an extra CA adds to a pod: its init container, volumes, the main container's mount and env."""
    pod = workload["spec"]["template"]["spec"]
    container = _container(workload)
    return {
        "init": [c for c in pod.get("initContainers", []) if c["name"] == "ca-bundle"],
        "volumes": {v["name"]: v for v in pod.get("volumes", []) if v["name"] in ("extra-ca", "ca-bundle")},
        "mounts": [m for m in container.get("volumeMounts", []) if m["name"] in ("extra-ca", "ca-bundle")],
        "env": {
            e["name"]: e.get("value")
            for e in container.get("env", [])
            if e["name"] in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE")
        },
    }


def test_an_extra_ca_reaches_every_pod_that_calls_out(project_root, chart_path, rendered):
    """extraCaCert (make cluster-deploy with EXTRA_CA_CERT) adds the CA to the backend's and each agent's trust.

    Each pod's init container runs the pod's own image, so it appends the CA to that
    image's bundle, and writes the result to an emptyDir that the main container reads
    through SSL_CERT_FILE and REQUESTS_CA_BUNDLE. The frontend and the datastores make
    no outbound HTTPS calls and get none of it, and nothing is added without the option.
    """
    docs = _render(project_root, chart_path, "--set", "extraCaCert.configMap=prometheus-extra-ca")
    workloads = _workloads(docs)
    callers = {"backend", "client-agent", *AGENTS}
    assert callers < set(workloads)
    for name in callers:
        wiring = _ca_wiring(workloads[name])
        assert [c["image"] for c in wiring["init"]] == [_container(workloads[name])["image"]], name
        assert wiring["volumes"]["extra-ca"]["configMap"]["name"] == "prometheus-extra-ca", name
        assert "emptyDir" in wiring["volumes"]["ca-bundle"], name
        assert wiring["mounts"] == [{"name": "ca-bundle", "mountPath": "/ca-bundle", "readOnly": True}], name
        assert wiring["env"] == {"SSL_CERT_FILE": CA_BUNDLE, "REQUESTS_CA_BUNDLE": CA_BUNDLE}, name
    empty = {"init": [], "volumes": {}, "mounts": [], "env": {}}
    for name in set(workloads) - callers:
        assert _ca_wiring(workloads[name]) == empty, f"{name} makes no outbound calls and needs no extra CA"
    for name, workload in _workloads(rendered).items():
        assert _ca_wiring(workload) == empty, f"{name} gets CA wiring with no extraCaCert.configMap"


def test_no_pod_mounts_a_service_account_token(rendered):
    """Nothing in the platform calls the Kubernetes API, so no pod gets a token to call it with."""
    workloads = _workloads(rendered)
    assert workloads
    for name, workload in workloads.items():
        assert workload["spec"]["template"]["spec"].get("automountServiceAccountToken") is False, name


def test_a_component_can_override_security_and_probes(project_root, chart_path):
    docs = _render(
        project_root,
        chart_path,
        "--set",
        "podSecurity.enabled=true",
        "--set",
        "clientAgent.security.runAsUser=12345",
        "--set",
        "agents.synthesis-agent.security.runAsNonRoot=false",
        "--set",
        "agents.synthesis-agent.security.readOnlyRootFilesystem=false",
        "--set",
        "backend.probes.readiness.periodSeconds=3",
    )
    deployments = _objects(docs, "Deployment")
    pod = deployments["client-agent"]["spec"]["template"]["spec"]["securityContext"]
    assert pod["runAsNonRoot"] is True and pod["runAsUser"] == 12345 and pod["fsGroup"] == 12345
    # An agent can opt out of non-root, and then keeps its image's user and HOME
    opted_out = deployments["synthesis-agent"]
    assert "runAsNonRoot" not in opted_out["spec"]["template"]["spec"]["securityContext"]
    assert _container(opted_out)["securityContext"]["readOnlyRootFilesystem"] is False
    assert _home(opted_out) is None
    assert _container(deployments["backend"])["readinessProbe"]["periodSeconds"] == 3


def test_scheduling_and_storage_class_options_reach_the_pods(project_root, chart_path):
    docs = _render(
        project_root,
        chart_path,
        "--set",
        "backend.nodeSelector.pool=platform",
        "--set",
        "adminDb.storageClass=gp3",
        "--set",
        "redis.storageClass=gp3",
    )
    assert _objects(docs, "Deployment")["backend"]["spec"]["template"]["spec"]["nodeSelector"] == {"pool": "platform"}
    for name in ("admin-db", "redis"):
        claim = _objects(docs, "StatefulSet")[name]["spec"]["volumeClaimTemplates"][0]["spec"]
        assert claim["storageClassName"] == "gp3"


def test_an_image_digest_is_appended_and_validated(project_root, chart_path):
    digest = "sha256:" + "a" * 64
    docs = _render(project_root, chart_path, "--set", f"backend.image.digest={digest}")
    assert _container(_objects(docs, "Deployment")["backend"])["image"].endswith(f":{TAG}@{digest}")
    with pytest.raises(subprocess.CalledProcessError):
        _render(project_root, chart_path, "--set", "backend.image.digest=latest")


def test_pods_roll_when_the_common_config_changes(project_root, chart_path):
    def annotation(*args: str) -> str:
        docs = _render(project_root, chart_path, *args)
        return _objects(docs, "Deployment")["backend"]["spec"]["template"]["metadata"]["annotations"]["checksum/config"]

    assert annotation() != annotation("--set", "commonEnv.CREDENTIAL_BROKER=vault")


LLM_CONFIG = """model_list:
  - model_name: default
    litellm_params:
      model: openai/some-model
      api_key: os.environ/LLM_API_KEY
      api_base: https://llm-gateway.example.com/v1
"""
LLM_CONFIG_PATH = "/etc/prometheus/llm/llm-config.yaml"


def _llm_mounts(workload: dict) -> list[dict]:
    return [m for m in _container(workload).get("volumeMounts", []) if m["name"] == "llm-config"]


def test_an_llm_config_file_reaches_every_agent(project_root, chart_path, tmp_path):
    """config.llm.configFile is the way to give agents a model_list in generated and existing mode.

    The chart puts the file in a ConfigMap, mounts it into the client-agent and each agent
    (not the backend, which makes no model calls) and points LLM_CONFIG_FILE at it.
    """
    config = tmp_path / "llm.yaml"
    config.write_text(LLM_CONFIG)
    docs = _render(project_root, chart_path, "--set-file", f"config.llm.configFile={config}")
    configmaps = _objects(docs, "ConfigMap")
    assert configmaps["prometheus-llm-config"]["data"] == {"llm-config.yaml": LLM_CONFIG}
    assert configmaps["prometheus-common"]["data"]["LLM_CONFIG_FILE"] == LLM_CONFIG_PATH

    workloads = _workloads(docs)
    for name in ["client-agent", *AGENTS]:
        pod = workloads[name]["spec"]["template"]["spec"]
        volumes = {v["name"]: v for v in pod["volumes"]}
        assert volumes["llm-config"] == {"name": "llm-config", "configMap": {"name": "prometheus-llm-config"}}, name
        assert _llm_mounts(workloads[name]) == [
            {"name": "llm-config", "mountPath": LLM_CONFIG_PATH.rsplit("/", 1)[0], "readOnly": True}
        ], name
    assert _llm_mounts(workloads["backend"]) == []


def test_no_llm_config_file_adds_nothing(rendered):
    assert "prometheus-llm-config" not in _objects(rendered, "ConfigMap")
    assert _objects(rendered, "ConfigMap")["prometheus-common"]["data"]["LLM_CONFIG_FILE"] == ""
    for name, workload in _workloads(rendered).items():
        assert _llm_mounts(workload) == [], name


def test_agents_roll_when_the_llm_config_file_changes(project_root, chart_path):
    def annotation(*args: str) -> str:
        docs = _render(project_root, chart_path, *args)
        return _objects(docs, "Deployment")["client-agent"]["spec"]["template"]["metadata"]["annotations"][
            "checksum/config"
        ]

    one = annotation("--set-string", "config.llm.configFile=model_list: []")
    assert one != annotation()
    assert one != annotation("--set-string", "config.llm.configFile=proxy_url: x")


def test_an_llm_config_file_and_an_llm_config_path_are_rejected_together(project_root, chart_path):
    with pytest.raises(subprocess.CalledProcessError) as error:
        _render(
            project_root,
            chart_path,
            "--set-string",
            "config.llm.configFile=model_list: []",
            "--set",
            "commonEnv.LLM_CONFIG_FILE=/app/llm.yaml",
        )
    assert "config.llm.configFile and commonEnv.LLM_CONFIG_FILE are both set" in error.value.stderr


def _pod_annotations(docs: list[dict], name: str) -> dict[str, str]:
    return _workloads(docs)[name]["spec"]["template"]["metadata"].get("annotations") or {}


def test_valkey_restarts_when_the_secrets_change_and_postgres_doesnt(project_root, chart_path):
    """Valkey takes REDIS_PASSWORD only at start, so it rolls with the apps when .env changes.

    Without this, a new REDIS_PASSWORD restarted the apps but not Valkey, and every
    app then got WRONGPASS. A common-config change doesn't reach Valkey, so it
    doesn't roll for one. Postgres sets its password only on first start, so a
    restart wouldn't help it (rotating ADMIN_DB_PASSWORD takes an ALTER ROLE).
    """
    docs = _render(project_root, chart_path, "--set-string", "envChecksum=h1234")
    assert _pod_annotations(docs, "redis") == {"checksum/env": "h1234"}
    assert _pod_annotations(docs, "backend")["checksum/env"] == "h1234"
    assert _pod_annotations(docs, "admin-db") == {}


def test_generated_mode_rolls_the_pods_when_a_supplied_secret_changes(project_root, chart_path):
    """envChecksum hashes .env, which generated mode doesn't read, so it hashes secrets.values too."""

    def annotations(password: str) -> dict[str, dict[str, str]]:
        docs = _render(
            project_root,
            chart_path,
            *GENERATED,
            "--set",
            f"secrets.values.redisPassword={password}",
        )
        return {name: _pod_annotations(docs, name) for name in ("backend", "client-agent", "redis")}

    first, second = annotations("one"), annotations("two")
    for name in first:
        assert first[name]["checksum/secrets"] != second[name]["checksum/secrets"], name
    assert first == annotations("one"), "the hash must not change between renders"


def test_client_agent_runs_one_replica(project_root, chart_path, rendered):
    """Staged uploads wait on the pod's local disk, so a second replica couldn't read them."""
    env = {e["name"] for e in _container(_objects(rendered, "Deployment")["client-agent"]).get("env", [])}
    # Nothing reads these; the chart set them for an S3 store the client-agent doesn't have
    assert not {"PROMETHEUS_STAGED_UPLOAD_BACKEND", "S3_BUCKET", "S3_ENDPOINT_URL"} & env
    with pytest.raises(subprocess.CalledProcessError) as err:
        _render(project_root, chart_path, "--set", "clientAgent.replicas=2")
    assert "clientAgent.replicas can't be above 1" in err.value.stderr


def test_backend_autoscaling_needs_a_cpu_request(project_root, chart_path):
    """The HPA scales on CPU utilization, which Kubernetes can't measure without a CPU request."""
    with pytest.raises(subprocess.CalledProcessError) as err:
        _render(project_root, chart_path, "--set", "backend.autoscaling.enabled=true")
    assert "needs backend.resources.requests.cpu" in err.value.stderr

    docs = _render(
        project_root,
        chart_path,
        "--set",
        "backend.autoscaling.enabled=true",
        "--set",
        "backend.resources.requests.cpu=250m",
    )
    hpa = _objects(docs, "HorizontalPodAutoscaler")["backend"]["spec"]
    assert hpa["scaleTargetRef"]["name"] == "backend" and hpa["minReplicas"] == 2
    # The HPA owns the replica count
    assert "replicas" not in _objects(docs, "Deployment")["backend"]["spec"]


def test_backend_disruption_budget_never_blocks_a_drain_by_default(project_root, chart_path):
    """maxUnavailable: 1 lets a drain evict the pod; minAvailable: 1 at one replica never would."""
    docs = _render(project_root, chart_path, "--set", "backend.podDisruptionBudget.enabled=true")
    spec = _objects(docs, "PodDisruptionBudget")["backend"]["spec"]
    assert spec["maxUnavailable"] == 1 and "minAvailable" not in spec

    docs = _render(
        project_root,
        chart_path,
        "--set",
        "backend.podDisruptionBudget.enabled=true",
        "--set",
        "backend.podDisruptionBudget.minAvailable=2",
    )
    spec = _objects(docs, "PodDisruptionBudget")["backend"]["spec"]
    assert spec["minAvailable"] == 2 and "maxUnavailable" not in spec


def test_an_agent_can_be_scaled_to_zero(project_root, chart_path, rendered):
    """replicas: 0 pauses an agent and keeps its config; with no replicas it runs one."""
    name = next(iter(AGENTS))
    assert _objects(rendered, "Deployment")[name]["spec"]["replicas"] == 1
    docs = _render(project_root, chart_path, "--set", f"agents.{name}.replicas=0")
    assert _objects(docs, "Deployment")[name]["spec"]["replicas"] == 0


@pytest.mark.parametrize("name", ["backend", "frontend", "client-agent", "admin-db", "redis"])
def test_an_agent_cant_take_a_name_the_chart_uses(project_root, chart_path, name):
    """It would render a second object of that name, and its pods would sit behind that Service."""
    with pytest.raises(subprocess.CalledProcessError) as err:
        _render(
            project_root,
            chart_path,
            "--set",
            f"agents.{name}.enabled=true",
            "--set",
            f"agents.{name}.image.repository=prometheus_x-devel",
        )
    assert f'agents.{name}: "{name}" is a name the chart already uses' in err.value.stderr


@pytest.mark.parametrize(
    "value, message",
    [
        ("backnd.enabled=true", "at '': additional properties 'backnd' not allowed"),
        ("backend.replics=2", "at '/backend': additional properties 'replics' not allowed"),
        (
            "agents.synthesis-agent.enabld=true",
            "at '/agents/synthesis-agent': additional properties 'enabld' not allowed",
        ),
        # Removed with the S3 staged-upload option; an old values file that sets it must fail
        (
            "clientAgent.stagedUploads.backend=s3",
            "at '/clientAgent': additional properties 'stagedUploads' not allowed",
        ),
        ("secrets.mode=vault", "at '/secrets/mode': value must be one of 'env', 'generated', 'existing'"),
        ("backend.replicas=-1", "at '/backend/replicas': minimum: got -1, want 0"),
        # helm reports this one at a wrong path, so only the pattern is checked
        ("agents.My_Agent.enabled=false", "'My_Agent' does not match pattern"),
    ],
)
def test_the_schema_rejects_values_the_chart_doesnt_take(project_root, chart_path, value, message):
    """values.schema.json turns away a typo or an unsupported value before any template runs.

    additionalProperties: false in every block is what makes a typo fail instead of being
    ignored, so a block that loses it starts taking typos with no error.
    """
    assert "synthesis-agent" in AGENTS
    with pytest.raises(subprocess.CalledProcessError) as err:
        _render(project_root, chart_path, "--set", value)
    assert "values don't meet the specifications of the schema" in err.value.stderr
    assert message in err.value.stderr


def _pod_labels(workload: dict) -> dict[str, str]:
    return workload["spec"]["template"]["metadata"]["labels"]


def _selects(selector: dict, labels: dict[str, str]) -> bool:
    return selector.get("matchLabels", {}).items() <= labels.items()


def _port_matches(rule_ports: list[dict], workload: dict, port: int) -> bool:
    """Whether a rule's ports cover the destination container's port, by number or by name."""
    names = {p["containerPort"]: p["name"] for p in _container(workload)["ports"]}
    return any(p["port"] in (port, names.get(port)) for p in rule_ports)


def _peer_matches(peers: list[dict], labels: dict[str, str]) -> bool:
    """In-release pods match podSelector-only peers; namespaceSelector and ipBlock peers are outside."""
    return any(set(peer) == {"podSelector"} and _selects(peer["podSelector"], labels) for peer in peers)


def _reachable(docs: list[dict], direction: str) -> set[tuple[str, str]]:
    """The (source, destination) workload pairs the rendered policies allow, on each destination's port.

    direction is "Ingress" (does the destination's policy admit the source) or "Egress"
    (does the source's policy let it out to the destination). A pod no policy of that
    type selects is open, as in Kubernetes.
    """
    policies = [p["spec"] for p in _objects(docs, "NetworkPolicy").values() if direction in p["spec"]["policyTypes"]]
    workloads = _workloads(docs)
    pairs = set()
    for src, src_w in workloads.items():
        for dst, dst_w in workloads.items():
            port = _container(dst_w)["ports"][0]["containerPort"]
            owner, peer = (dst_w, src_w) if direction == "Ingress" else (src_w, dst_w)
            selecting = [p for p in policies if _selects(p["podSelector"], _pod_labels(owner))]
            key, peers_key = ("ingress", "from") if direction == "Ingress" else ("egress", "to")
            if not selecting or any(
                _peer_matches(rule.get(peers_key, []), _pod_labels(peer)) and _port_matches(rule["ports"], dst_w, port)
                for p in selecting
                for rule in p.get(key, [])
            ):
                pairs.add((src, dst))
    return pairs


def _allowed_paths() -> set[tuple[str, str]]:
    """Who calls whom: what the Compose stack and the review's default-deny run needed."""
    agents = ["client-agent", *AGENTS]
    paths = {("frontend", "backend"), ("backend", "admin-db"), ("backend", "redis")}
    for agent in agents:
        paths |= {(agent, "backend"), (agent, "redis"), ("backend", agent)}
        paths |= {(agent, other) for other in agents}
    return paths


def test_no_network_policies_by_default(rendered):
    assert _objects(rendered, "NetworkPolicy") == {}


def test_every_agent_carries_the_agent_component_label(rendered):
    """One label selects the client-agent and every agent, so a policy needn't list them by name."""
    for name, workload in _workloads(rendered).items():
        is_agent = name in {"client-agent", *AGENTS}
        assert (_pod_labels(workload).get("app.kubernetes.io/component") == "agent") is is_agent, name
        assert (workload["metadata"]["labels"].get("app.kubernetes.io/component") == "agent") is is_agent, name
        assert "app.kubernetes.io/component" not in workload["spec"]["selector"]["matchLabels"], name


def test_network_policies_admit_only_the_paths_the_release_uses(project_root, chart_path):
    """Each pod accepts only its callers: the frontend and agents can't reach admin-db (SEC-6).

    Egress stays open unless asked for, as an egress policy would cut the pods off
    from everything outside the release.
    """
    docs = _render(project_root, chart_path, "--set", "networkPolicy.enabled=true")
    assert _reachable(docs, "Ingress") == _allowed_paths()
    assert ("frontend", "admin-db") not in _reachable(docs, "Ingress")
    for policy in _objects(docs, "NetworkPolicy").values():
        assert policy["spec"]["policyTypes"] == ["Ingress"]
    assert len(_reachable(docs, "Egress")) == len(_workloads(docs)) ** 2


INGRESS_PEER = {
    "namespaceSelector": {"matchLabels": {"kubernetes.io/metadata.name": "kube-system"}},
    "podSelector": {"matchLabels": {"app.kubernetes.io/name": "traefik"}},
}


def test_the_ingress_controller_reaches_the_frontend_and_the_backend_through_ingress_from(project_root, chart_path):
    """The Ingress sends /api straight to the backend, so both need the controller admitted.

    With no ingressFrom, the frontend admits no one: an empty `from` would admit everyone.
    """
    policies = _objects(_render(project_root, chart_path, "--set", "networkPolicy.enabled=true"), "NetworkPolicy")
    assert policies["frontend"]["spec"]["ingress"] == []

    docs = _render(
        project_root,
        chart_path,
        "--set",
        "networkPolicy.enabled=true",
        "--set-json",
        f"networkPolicy.ingressFrom=[{json.dumps(INGRESS_PEER)}]",
    )
    policies = _objects(docs, "NetworkPolicy")
    for name in ["frontend", "backend"]:
        assert [rule for rule in policies[name]["spec"]["ingress"] if INGRESS_PEER in rule["from"]], name
    for name in ["agents", "admin-db", "redis"]:
        assert all(INGRESS_PEER not in rule["from"] for rule in policies[name]["spec"]["ingress"]), name
    assert _reachable(docs, "Ingress") == _allowed_paths()


EXTERNAL_EGRESS = {"to": [{"ipBlock": {"cidr": "10.20.0.0/16"}}], "ports": [{"port": 443, "protocol": "TCP"}]}


def test_egress_policies_let_out_dns_the_release_paths_and_the_extra_rules(project_root, chart_path):
    """For a namespace that denies egress by default: the same paths, DNS for every pod, and
    egress.extra (the LLM provider, DeepLynx, OIDC, ...) for the backend and agents only."""
    docs = _render(
        project_root,
        chart_path,
        "--set",
        "networkPolicy.enabled=true",
        "--set",
        "networkPolicy.egress.enabled=true",
        "--set-json",
        f"networkPolicy.egress.extra=[{json.dumps(EXTERNAL_EGRESS)}]",
    )
    assert _reachable(docs, "Egress") == _allowed_paths()
    dns = {
        "to": [{"namespaceSelector": {"matchLabels": {"kubernetes.io/metadata.name": "kube-system"}}}],
        "ports": [{"port": 53, "protocol": "UDP"}, {"port": 53, "protocol": "TCP"}],
    }
    for name, policy in _objects(docs, "NetworkPolicy").items():
        assert policy["spec"]["policyTypes"] == ["Ingress", "Egress"], name
        assert policy["spec"]["egress"][0] == dns, name
        assert (EXTERNAL_EGRESS in policy["spec"]["egress"]) is (name in {"backend", "agents"}), name


OTEL_OPT_OUT = "instrumentation.opentelemetry.io/inject-python"
# --set splits keys on dots, so the dots in an annotation's name are escaped
OTEL_OPT_OUT_KEY = OTEL_OPT_OUT.replace(".", "\\.")


def test_pod_annotations_reach_every_pod(project_root, chart_path):
    """A mutating webhook's opt-out (the OpenTelemetry operator's) has to be on every pod,
    or restricted Pod Security rejects the init container it injects."""
    docs = _render(project_root, chart_path, "--set-string", f"podAnnotations.{OTEL_OPT_OUT_KEY}=false")
    workloads = _workloads(docs)
    assert {"backend", "frontend", "client-agent", "admin-db", "redis", *AGENTS} <= set(workloads)
    for name in workloads:
        assert _pod_annotations(docs, name)[OTEL_OPT_OUT] == "false", name


@pytest.mark.parametrize(
    "component, workload",
    [
        ("backend", "backend"),
        ("frontend", "frontend"),
        ("clientAgent", "client-agent"),
        ("adminDb", "admin-db"),
        ("redis", "redis"),
        ("agents.synthesis-agent", "synthesis-agent"),
    ],
)
def test_a_component_pod_annotation_wins_over_the_global_one(project_root, chart_path, component, workload):
    docs = _render(
        project_root,
        chart_path,
        "--set-string",
        "podAnnotations.example\\.com/team=platform",
        "--set-string",
        f"{component}.podAnnotations.example\\.com/team=mine",
    )
    for name in _workloads(docs):
        assert _pod_annotations(docs, name)["example.com/team"] == ("mine" if name == workload else "platform"), name


def test_the_charts_checksums_win_over_pod_annotations(project_root, chart_path, rendered):
    """A checksum set by hand would stop the pods rolling when their config changes."""
    docs = _render(
        project_root,
        chart_path,
        "--set-string",
        "podAnnotations.checksum/config=mine",
        "--set-string",
        "backend.podAnnotations.checksum/config=mine",
    )
    for name in ["backend", "client-agent", *AGENTS]:
        assert _pod_annotations(docs, name)["checksum/config"] == _pod_annotations(rendered, name)["checksum/config"]


def test_no_pod_annotations_by_default(rendered):
    for name in ["frontend", "admin-db"]:
        assert "annotations" not in _workloads(rendered)[name]["spec"]["template"]["metadata"], name
    assert set(_pod_annotations(rendered, "backend")) == {"checksum/config"}


def test_a_pod_annotation_must_be_a_string(project_root, chart_path):
    with pytest.raises(subprocess.CalledProcessError) as error:
        _render(project_root, chart_path, "--set", "podAnnotations.example\\.com/off=false")
    assert "at '/podAnnotations/example.com~1off': got boolean, want string" in error.value.stderr
