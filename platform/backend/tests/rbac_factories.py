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

"""Shared builders for the RBAC route tests (organizations, projects, roles, grants).

Each builder writes one row through the test's ``wire_db_session`` and commits, so a
test reads as a short setup script::

    provider = await make_provider(db)
    org = await make_org(db, provider)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    client = client_as(monkeypatch, username="bob", role="user")

Plain async functions rather than pytest fixtures: tests call them with arguments, in
order, and often several times.
"""

from __future__ import annotations

import uuid
from typing import Any, Optional

from fastapi.testclient import TestClient

from app.db.models import (
    Action,
    OidcProvider,
    Organization,
    OrganizationUser,
    OrganizationUserRole,
    Permission,
    Project,
    ProjectUserRole,
    Resource,
    Role,
    RolePermission,
    User,
)


def client_as(monkeypatch: Any, *, username: str, role: str) -> TestClient:
    """A client whose session cookie signs it in as *username* with *role*.

    The username is what the session's ``sub`` claim carries; for routes that look the
    caller up in ``users``, create a matching row with :func:`make_user`.
    """
    from app import security
    from app.main import app

    monkeypatch.setattr(security.settings, "jwt_secret", "test-secret", raising=False)
    token = security.issue_token(security.User(identifier=username, role=role), sid=f"s-{username}")
    client = TestClient(app)
    client.cookies.set("prometheus_session", token)
    return client


async def make_user(db: Any, username: str, role: str = "user") -> User:
    row = User(username=username, role=role, provider="credentials", password_hash="x")
    db.add(row)
    await db.commit()
    return row


async def make_provider(db: Any, provider_id: Optional[str] = None) -> OidcProvider:
    """An OIDC provider. Each call gets its own ``provider_id`` unless one is given,
    since the column is unique: a test that needs two providers calls this twice."""
    row = OidcProvider(
        provider_id=provider_id or f"idp-{uuid.uuid4().hex[:8]}",
        display_name="Corp",
        issuer_url="https://idp.example",
        client_id="cid",
        client_secret_encrypted=b"x",
    )
    db.add(row)
    await db.commit()
    return row


async def make_org(db: Any, provider: OidcProvider, name: str = "Reactor Design", **kwargs: Any) -> Organization:
    row = Organization(name=name, oidc_provider_id=provider.id, **kwargs)
    db.add(row)
    await db.commit()
    return row


async def make_member(db: Any, org: Organization, user: User) -> OrganizationUser:
    row = OrganizationUser(user_id=user.id, organization_id=org.id)
    db.add(row)
    await db.commit()
    return row


async def make_project(db: Any, org: Organization, name: str = "Core Design", **kwargs: Any) -> Project:
    row = Project(organization_id=org.id, name=name, **kwargs)
    db.add(row)
    await db.commit()
    return row


async def make_resource(db: Any, name: str) -> Resource:
    row = Resource(name=name)
    db.add(row)
    await db.commit()
    return row


async def make_action(db: Any, name: str) -> Action:
    row = Action(name=name)
    db.add(row)
    await db.commit()
    return row


async def make_permission(db: Any, resource: Resource, action: Action) -> Permission:
    row = Permission(resource_id=resource.id, action_id=action.id)
    db.add(row)
    await db.commit()
    return row


async def make_role(
    db: Any, *, org: Optional[Organization] = None, project: Optional[Project] = None, name: str = "Design Engineer"
) -> Role:
    """A role scoped to *org* or to *project* (pass exactly one)."""
    row = Role(organization_id=org.id if org else None, project_id=project.id if project else None, name=name)
    db.add(row)
    await db.commit()
    return row


async def make_role_permission(db: Any, role: Role, permission: Permission) -> RolePermission:
    row = RolePermission(role_id=role.id, permission_id=permission.id)
    db.add(row)
    await db.commit()
    return row


async def grant_org_role(db: Any, org: Organization, user: User, role: Role) -> OrganizationUserRole:
    """Grant *role* to *user* in *org*. The user must already be a member."""
    row = OrganizationUserRole(
        role_id=role.id, organization_users_organization_id=org.id, organization_users_user_id=user.id
    )
    db.add(row)
    await db.commit()
    return row


async def grant_project_role(db: Any, project: Project, user: User, role: Role) -> ProjectUserRole:
    row = ProjectUserRole(project_id=project.id, user_id=user.id, role_id=role.id)
    db.add(row)
    await db.commit()
    return row
