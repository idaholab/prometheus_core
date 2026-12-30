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

import re
from typing import Annotated, Any, Dict, List, Literal, Mapping, Optional, Union

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StringConstraints,
)

#: The manifest format this SDK writes.
MANIFEST_VERSION = 1

#: Who one instance of the agent may serve.
Scope = Literal["shared", "user", "conversation"]

# An RFC 1123 label, as the platform requires of an agent name.
AGENT_NAME_PATTERN = r"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$"
AgentName = Annotated[str, StringConstraints(pattern=AGENT_NAME_PATTERN)]

# The platform reads a manifest from an image it has not approved yet, and turns
# what it asks for into network policy, volumes and grants. So every value has one
# narrow form and every string and list has a limit.

#: The most entries a list or mapping in a manifest may have.
MAX_ITEMS = 32

_DNS_LABEL = r"[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?"


def _check_egress(value: str) -> str:
    host, _, port = value.rpartition(":")
    if len(host) > 253:
        raise ValueError("the host is longer than 253 characters")
    if not 1 <= int(port) <= 65535:
        raise ValueError("the port is not between 1 and 65535")
    return value


# An outside host the agent wants to reach, as "host:port": a DNS name and a port.
EgressHost = Annotated[
    str,
    StringConstraints(pattern=rf"^{_DNS_LABEL}(\.{_DNS_LABEL})*:[0-9]{{1,5}}$"),
    AfterValidator(_check_egress),
]
# The name of a service type, an action or a tag.
Name = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9._:-]*$", max_length=63)]
# The name of a resource, such as "cpu", "memory" or "nvidia.com/gpu".
ResourceName = Annotated[
    str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9._/-]*$", max_length=128)
]
# A Kubernetes quantity, such as "10Gi", "250m" or "0.5".
Quantity = Annotated[
    str,
    StringConstraints(
        pattern=r"^[0-9]+(\.[0-9]+)?(m|k|M|G|T|P|E|Ki|Mi|Gi|Ti|Pi|Ei)?$", max_length=32
    ),
]


def _not_a_bool(value: Any) -> Any:
    # JSON `true` equals 1 in Python, and would otherwise pass as version 1.
    if isinstance(value, bool):
        raise ValueError("manifest_version is a number, not true or false")
    return value


class _Strict(BaseModel):
    # An unknown field is an error, so a typo can't pass as a request for nothing.
    model_config = ConfigDict(extra="forbid")


class ServiceRequest(_Strict):
    """A platform service the agent wants to use, and the actions it wants on it."""

    service_type: Name
    #: Empty means the service's implied ``use`` action.
    actions: List[Name] = Field(default_factory=list, max_length=MAX_ITEMS)


class CacheRequest(_Strict):
    """A read-only volume shared by the agent's instances, for example for models.

    The agent asks only for a size. The platform chooses where to mount the volume
    and gives the agent that path in ``PROMETHEUS_CACHE_DIR``.
    """

    size: Quantity


class ResourceHints(_Strict):
    """What the agent expects to need. A hint shown to the administrator, never a limit."""

    requests: Dict[ResourceName, Quantity] = Field(default_factory=dict, max_length=MAX_ITEMS)


def _default_scopes() -> List[Scope]:
    return ["shared"]


class ManifestDeclaration(_Strict):
    """What an agent's code declares. The defaults describe an agent as it runs today."""

    #: Defaults to the name the agent registers under (from its card).
    agent_name: Optional[AgentName] = None
    scopes: List[Scope] = Field(default_factory=_default_scopes, min_length=1, max_length=3)
    services: List[ServiceRequest] = Field(default_factory=list, max_length=MAX_ITEMS)
    accepts_tags: List[Name] = Field(default_factory=list, max_length=MAX_ITEMS)
    egress: List[EgressHost] = Field(default_factory=list, max_length=MAX_ITEMS)
    cache: Optional[CacheRequest] = None
    resources: Optional[ResourceHints] = None


class AgentManifest(ManifestDeclaration):
    """The content of ``manifest.json``."""

    manifest_version: Annotated[Literal[1], BeforeValidator(_not_a_bool)] = 1
    agent_name: AgentName  # type: ignore[assignment]

    def to_json_dict(self) -> Dict[str, Any]:
        """Return the manifest as it is written to ``manifest.json``."""
        return self.model_dump(mode="json", exclude_none=True)


_DECLARATION_FIELDS = frozenset(ManifestDeclaration.model_fields)

# An agent written before 0.21.0 may hold something of its own in "manifest".
_RESERVED_HINT = (
    "Since SDK 0.21.0 the SDK reads that attribute as what the agent asks of the "
    "platform. Set manifest = ManifestDeclaration(...), or rename the attribute if the "
    "agent uses it for something else."
)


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
        ValueError: If the declaration is not one of those types or has a field
            a manifest does not have (the message says the SDK reads the
            attribute, for an agent that used the name for something else), if
            a field has a bad value (a ``pydantic.ValidationError``, which is a
            ``ValueError``), or if no name is declared and the default one is
            not an RFC 1123 label. That message says where the name came from
            and how to set one.
    """
    if declaration is None:
        declared = ManifestDeclaration()
    elif isinstance(declaration, ManifestDeclaration):
        declared = declaration
    elif isinstance(declaration, Mapping):
        unknown = sorted(str(key) for key in declaration if key not in _DECLARATION_FIELDS)
        if unknown:
            raise ValueError(
                'the agent\'s "manifest" attribute has fields a manifest does not have: '
                f"{', '.join(unknown)}. {_RESERVED_HINT}"
            )
        declared = ManifestDeclaration.model_validate(dict(declaration))
    else:
        raise ValueError(
            f'the agent\'s "manifest" attribute is a {type(declaration).__name__}, not a '
            f"ManifestDeclaration. {_RESERVED_HINT}"
        )
    fields = declared.model_dump(exclude_none=True)
    if "agent_name" not in fields:
        if not re.fullmatch(AGENT_NAME_PATTERN, default_agent_name):
            raise ValueError(
                f"the agent name {default_agent_name!r} is not valid. It comes from the "
                "name on the agent's card, lowercased and with spaces as hyphens. An "
                "agent name has only lowercase letters, digits and hyphens, starts and "
                "ends with a letter or digit, and has at most 63 characters. Rename the "
                "card, or set a name on the agent class: "
                'manifest = ManifestDeclaration(agent_name="my-agent")'
            )
        fields["agent_name"] = default_agent_name
    return AgentManifest.model_validate(fields)


def manifest_json_schema() -> Dict[str, Any]:
    """Return the JSON schema of ``manifest.json``, version 1."""
    return AgentManifest.model_json_schema()
