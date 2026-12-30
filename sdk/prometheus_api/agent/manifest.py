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

"""The agent manifest: what an agent image asks of the platform.

``manifest.json`` sits beside ``card.json`` in the last layer of an agent image
(``prometheus_api.agent.describe`` writes both). Everything in it is a request;
the administrator's approval decides. See the platform design document
``platform/docs/design/agent-registration.md``, section 4.

An agent declares its requests with a class attribute::

    class MyAgent(PrometheusAgent):
        manifest = ManifestDeclaration(scopes=["shared", "user"])

An agent that declares nothing gets the defaults of :class:`ManifestDeclaration`.

The manifest names no port. The platform chooses the port an instance listens on
and sets ``AGENT_PORT`` when it starts it, which ``PrometheusAgent.run()`` reads.

The platform backend validates a manifest with the same model the SDK writes it
with (:class:`AgentManifest`, or :func:`manifest_json_schema` for the JSON schema).
"""

from typing import Annotated, Any, Dict, List, Literal, Mapping, Optional, Union

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

#: The manifest format this SDK writes.
MANIFEST_VERSION = 1

#: Who one instance of the agent may serve.
Scope = Literal["shared", "user", "conversation"]

# An RFC 1123 label, as the platform requires of an agent name.
AgentName = Annotated[str, StringConstraints(pattern=r"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")]
# An outside host the agent wants to reach, as "host:port".
EgressHost = Annotated[
    str, StringConstraints(pattern=r"^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?:[0-9]{1,5}$")
]
NonEmpty = Annotated[str, StringConstraints(min_length=1)]


class _Strict(BaseModel):
    # An unknown field is an error, so a typo can't pass as a request for nothing.
    model_config = ConfigDict(extra="forbid")


class ServiceRequest(_Strict):
    """A platform service the agent wants to use, and the actions it wants on it."""

    service_type: NonEmpty
    #: Empty means the service's implied ``use`` action.
    actions: List[NonEmpty] = Field(default_factory=list)


class CacheRequest(_Strict):
    """A read-only volume shared by the agent's instances, for example for models."""

    mount_path: Annotated[str, StringConstraints(pattern=r"^/.+")]
    size: NonEmpty


class ResourceHints(_Strict):
    """What the agent expects to need. A hint shown to the administrator, never a limit."""

    requests: Dict[NonEmpty, NonEmpty] = Field(default_factory=dict)


def _default_scopes() -> List[Scope]:
    return ["shared"]


class ManifestDeclaration(_Strict):
    """What an agent's code declares. The defaults describe an agent as it runs today."""

    #: Defaults to the name the agent registers under (from its card).
    agent_name: Optional[AgentName] = None
    scopes: List[Scope] = Field(default_factory=_default_scopes, min_length=1)
    services: List[ServiceRequest] = Field(default_factory=list)
    accepts_tags: List[NonEmpty] = Field(default_factory=list)
    egress: List[EgressHost] = Field(default_factory=list)
    cache: Optional[CacheRequest] = None
    resources: Optional[ResourceHints] = None


class AgentManifest(ManifestDeclaration):
    """The content of ``manifest.json``."""

    manifest_version: Literal[1] = 1
    agent_name: AgentName  # type: ignore[assignment]

    def to_json_dict(self) -> Dict[str, Any]:
        """Return the manifest as it is written to ``manifest.json``."""
        return self.model_dump(mode="json", exclude_none=True)


def build_manifest(
    declaration: Union[ManifestDeclaration, Mapping[str, Any], None],
    *,
    default_agent_name: str,
) -> AgentManifest:
    """Turn an agent's declaration into its manifest.

    Args:
        declaration: The agent's ``manifest`` attribute: a
            :class:`ManifestDeclaration`, a plain mapping with the same fields,
            or ``None`` for the defaults.
        default_agent_name: The name to use when the declaration sets none.

    Raises:
        pydantic.ValidationError: If a field is unknown or has a bad value,
            including an agent name that is not an RFC 1123 label.
    """
    if declaration is None:
        declared = ManifestDeclaration()
    elif isinstance(declaration, ManifestDeclaration):
        declared = declaration
    else:
        declared = ManifestDeclaration.model_validate(dict(declaration))
    fields = declared.model_dump(exclude_none=True)
    fields.setdefault("agent_name", default_agent_name)
    return AgentManifest.model_validate(fields)


def manifest_json_schema() -> Dict[str, Any]:
    """Return the JSON schema of ``manifest.json``, version 1."""
    return AgentManifest.model_json_schema()
