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

"""Derive the Anthropic-native endpoint the Claude Code CLI needs.

The platform's LLM profiles describe OpenAI-compatible LiteLLM entries
(``api_base: https://host/v1``, ``model: openai/claude-...``). The Claude Agent
SDK drives the Claude Code CLI, which speaks the Anthropic Messages API, so the
entry is translated: the ``/v1`` suffix comes off the base URL (the CLI appends
``/v1/messages`` itself) and the provider prefix comes off the model name. Only
profiles whose chosen alias is a Claude model are supported; anything else
fails fast rather than silently pointing the CLI somewhere it cannot work.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Mapping

from prometheus_api.llm_client import LLMConfig, LLMConfigError

DEFAULT_ALIAS = "large"


@dataclass(frozen=True)
class ClaudeEndpoint:
    """Where and as whom the Claude Code CLI calls the model."""

    base_url: str
    auth_token: str
    model: str

    def cli_env(self) -> dict[str, str]:
        """Environment variables that point the CLI at this endpoint.

        ``ANTHROPIC_AUTH_TOKEN`` is sent as a bearer token, which both the
        Anthropic API and LiteLLM's Anthropic passthrough accept.
        """
        return {
            "ANTHROPIC_BASE_URL": self.base_url,
            "ANTHROPIC_AUTH_TOKEN": self.auth_token,
            "ANTHROPIC_MODEL": self.model,
            # Subagents and background calls use the small/fast model slot;
            # keep them on the same deployment-approved model.
            "ANTHROPIC_DEFAULT_HAIKU_MODEL": self.model,
            "ANTHROPIC_DEFAULT_SONNET_MODEL": self.model,
            "ANTHROPIC_DEFAULT_OPUS_MODEL": self.model,
        }


def _strip_provider_prefix(model: str) -> str:
    # "openai/claude-opus-5-5-awsgov" -> "claude-opus-5-5-awsgov";
    # "anthropic/claude-opus-5-5" -> "claude-opus-5-5".
    return model.split("/", 1)[1] if "/" in model else model


def _anthropic_base_url(api_base: str) -> str:
    base = api_base.strip().rstrip("/")
    if base.endswith("/v1"):
        base = base[: -len("/v1")]
    return base


def endpoint_from_litellm_params(alias: str, params: Mapping[str, Any]) -> ClaudeEndpoint:
    """Translate one LiteLLM ``litellm_params`` mapping into a CLI endpoint."""
    model = _strip_provider_prefix(str(params.get("model", "")).strip())
    if not model.startswith("claude"):
        raise LLMConfigError(
            f"LLM alias {alias!r} maps to {model!r}, which is not a Claude model. "
            "The code agent drives Claude Code and needs a Claude model; use the "
            "anthropic or inl_litellm profile, or set CODE_AGENT_MODEL_ALIAS to a "
            "Claude alias."
        )
    api_base = str(params.get("api_base") or "").strip()
    if not api_base:
        raise LLMConfigError(f"LLM alias {alias!r} has no api_base")
    if api_base.startswith("os.environ/"):
        raise LLMConfigError(f"LLM alias {alias!r} api_base references an unset {api_base}")
    api_key = str(params.get("api_key") or "").strip()
    if not api_key or api_key.startswith("os.environ/"):
        raise LLMConfigError(
            f"LLM alias {alias!r} has no API key; set the variable its api_key "
            "references (usually LLM_API_KEY)"
        )
    return ClaudeEndpoint(
        base_url=_anthropic_base_url(api_base),
        auth_token=api_key,
        model=model,
    )


def resolve_claude_endpoint(
    alias: str = DEFAULT_ALIAS, config: LLMConfig | None = None
) -> ClaudeEndpoint:
    """Resolve *alias* from the configured LLM profile into a CLI endpoint."""
    config = config or LLMConfig.from_env()
    models = config.load_fallback_models()
    entry = models.get(alias)
    if entry is None:
        available = ", ".join(sorted(models)) or "none"
        raise LLMConfigError(
            f"{config.describe_source()} has no {alias!r} alias (available: {available})"
        )
    return endpoint_from_litellm_params(alias, entry.litellm_params)
