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

"""Static checks for the local Keycloak realm and its OIDC wiring."""

import json

import yaml


def test_oidc_compose_is_valid_yaml(project_root):
    """docker-compose.oidc.yml parses and looks like a compose file.

    On its own it lacks ``agent-network`` (from docker-compose.yml) so
    ``docker compose config`` would fail — that is expected. The combined
    ``-f docker-compose.yml -f docker-compose.oidc.yml`` case is exercised by
    the Makefile's ``COMPOSE_FILES`` when ``LOCAL_OIDC=true``.
    """
    path = project_root / "docker-compose.oidc.yml"
    assert path.is_file(), f"{path} does not exist"
    data = yaml.safe_load(path.read_text())
    assert isinstance(data, dict)
    assert "services" in data
    assert "keycloak" in data["services"]
    assert "keycloak-db" in data["services"]
    assert "volumes" in data
    assert "keycloak-db-data" in data["volumes"]


def _realm_clients(project_root):
    path = project_root / "keycloak" / "realm-prometheus.json"
    assert path.is_file(), f"{path} does not exist"
    data = json.loads(path.read_text())
    return data


def test_realm_redirect_uris_cover_both_profiles(project_root):
    """The realm allows the callback for both dev (5150) and prod (8080).

    If BACKEND_PUBLIC_URL or the callback route changes, this breaks sign-in
    with a silent Keycloak 'Invalid parameter: redirect_uri' — catch it here.
    """
    data = _realm_clients(project_root)
    clients = {c["clientId"]: c for c in data.get("clients", [])}
    assert "prometheus-platform" in clients, "prometheus-platform client missing from realm"
    redirect_uris = set(clients["prometheus-platform"].get("redirectUris", []))
    assert "http://localhost:5150/api/auth/callback/keycloak" in redirect_uris
    assert "http://localhost:8080/api/auth/callback/keycloak" in redirect_uris


def test_realm_redirect_uris_use_callback_route(project_root):
    """Every redirectUri in the realm ends with the platform's callback route."""
    data = _realm_clients(project_root)
    for client in data.get("clients", []):
        for uri in client.get("redirectUris", []):
            assert uri.endswith("/api/auth/callback/keycloak"), (
                f"unexpected redirectUri {uri!r} in client {client.get('clientId')!r}"
            )
