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

"""Context-window lookup and context-overflow errors (REQ-005-21 to REQ-005-23)."""

from __future__ import annotations

import httpx
import litellm
import pytest
import yaml

from prometheus_api.llm_client import (
    AsyncLLMClient,
    LLMAliasError,
    LLMClient,
    LLMConfig,
    LLMContextWindowError,
    LLMProviderError,
)
from prometheus_api.llm_client.provider_errors import MAX_DETAIL_CHARS, is_context_overflow
from prometheus_api.llm_configs import get_llm_config_path

THROTTLED = "Too many tokens, please wait before trying again."
# The overflow phrase sits past the part of the body that ends up in ``detail``.
LONG_OVERFLOW = "x" * 400 + " prompt is too long: 215000 tokens > 200000 maximum"


def _config(tmp_path, model_info: str = "", proxy_url: str | None = None) -> LLMConfig:
    path = tmp_path / "llm_config.yaml"
    path.write_text(
        "model_list:\n"
        "  - model_name: default\n"
        "    litellm_params:\n"
        "      model: openai/default-model\n"
        f"{model_info}"
        "  - model_name: small\n"
        "    litellm_params:\n"
        "      model: openai/small-model\n",
        encoding="utf-8",
    )
    return LLMConfig(config_file=path, proxy_url=proxy_url)


def _declared(value: str) -> str:
    return f"    model_info:\n      max_input_tokens: {value}\n"


def _litellm_knows(monkeypatch, windows: dict[str, object]) -> list[str]:
    """Make LiteLLM's model map answer from *windows*; returns the models it was asked for."""
    asked: list[str] = []

    def get_model_info(model: str) -> dict[str, object]:
        asked.append(model)
        if model not in windows:
            raise ValueError(f"This model isn't mapped yet: {model}")
        return {"max_input_tokens": windows[model]}

    monkeypatch.setattr(litellm, "get_model_info", get_model_info)
    return asked


class _FakeLiteLLMError(Exception):
    def __init__(self, message: str, status_code: int, body: object = None):
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.body = body


def _direct_client(monkeypatch, tmp_path, error: Exception) -> LLMClient:
    def fake_completion(**kwargs):
        raise error

    monkeypatch.setattr(litellm, "completion", fake_completion)
    return LLMClient(config=_config(tmp_path))


def _proxy_client(tmp_path, status_code: int, body: str) -> LLMClient:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/models":
            return httpx.Response(200, json={"data": [{"id": "default"}]}, request=request)
        return httpx.Response(status_code, text=body, request=request)

    return LLMClient(
        config=_config(tmp_path, proxy_url="http://proxy"),
        http_client=httpx.Client(transport=httpx.MockTransport(handler)),
    )


def test_model_info_window_is_loaded_per_alias(tmp_path):
    models = _config(tmp_path, _declared("200000")).load_fallback_models()

    assert models["default"].max_input_tokens == 200000
    assert models["small"].max_input_tokens is None


def test_model_info_without_a_window_declares_none(tmp_path):
    models = _config(tmp_path, "    model_info:\n      mode: chat\n").load_fallback_models()

    assert models["default"].max_input_tokens is None


@pytest.mark.parametrize(
    "model_info",
    [
        "    model_info: 200000\n",
        _declared("0"),
        _declared("-5"),
        _declared("true"),
        _declared('"200000"'),
        _declared("1.5"),
    ],
)
def test_malformed_model_info_is_rejected(tmp_path, model_info):
    with pytest.raises(ValueError, match="'default' model_info"):
        _config(tmp_path, model_info).load_fallback_models()


@pytest.mark.asyncio
async def test_declared_window_wins_over_litellm(monkeypatch, tmp_path):
    asked = _litellm_knows(monkeypatch, {"openai/default-model": 128000})
    config = _config(tmp_path, _declared("200000"))

    assert LLMClient(config=config).context_window("default") == 200000
    assert await AsyncLLMClient(config=config).context_window("default") == 200000
    assert asked == []


@pytest.mark.asyncio
async def test_undeclared_window_comes_from_litellm(monkeypatch, tmp_path):
    _litellm_knows(monkeypatch, {"openai/small-model": 128000})
    config = _config(tmp_path, _declared("200000"))

    assert LLMClient(config=config).context_window("small") == 128000
    assert await AsyncLLMClient(config=config).context_window("small") == 128000


@pytest.mark.parametrize("window", [None, 0, True, "128000"])
def test_window_is_unknown_when_litellm_has_no_usable_figure(monkeypatch, tmp_path, window):
    _litellm_knows(monkeypatch, {"openai/small-model": window})
    client = LLMClient(config=_config(tmp_path))

    assert client.context_window("small") is None
    assert client.context_window("default") is None  # not in LiteLLM's map at all


def test_missing_alias_raises_without_a_proxy(tmp_path):
    with pytest.raises(LLMAliasError, match="'large' is not available"):
        LLMClient(config=_config(tmp_path)).context_window("large")


@pytest.mark.asyncio
async def test_async_missing_alias_raises_without_a_proxy(tmp_path):
    with pytest.raises(LLMAliasError, match="'large' is not available"):
        await AsyncLLMClient(config=_config(tmp_path)).context_window("large")


def test_behind_a_proxy_only_the_yaml_is_read(monkeypatch, tmp_path):
    asked = _litellm_knows(monkeypatch, {"openai/small-model": 128000})

    def no_request(request: httpx.Request) -> httpx.Response:
        raise AssertionError("context_window must not contact the proxy")

    client = LLMClient(
        config=_config(tmp_path, _declared("200000"), proxy_url="http://proxy"),
        http_client=httpx.Client(transport=httpx.MockTransport(no_request)),
    )

    assert client.context_window("default") == 200000
    assert client.context_window("small") is None  # the proxy decides the model
    assert client.context_window("large") is None  # the proxy may still serve it
    assert asked == []


@pytest.mark.asyncio
async def test_async_behind_a_proxy_only_the_yaml_is_read(monkeypatch, tmp_path):
    asked = _litellm_knows(monkeypatch, {"openai/small-model": 128000})

    def no_request(request: httpx.Request) -> httpx.Response:
        raise AssertionError("context_window must not contact the proxy")

    client = AsyncLLMClient(
        config=_config(tmp_path, _declared("200000"), proxy_url="http://proxy"),
        http_client=httpx.AsyncClient(transport=httpx.MockTransport(no_request)),
    )

    assert await client.context_window("default") == 200000
    assert await client.context_window("small") is None  # the proxy decides the model
    assert await client.context_window("large") is None  # the proxy may still serve it
    assert asked == []
    await client.aclose()


def test_anthropic_profile_declares_its_chat_windows():
    payload = yaml.safe_load(get_llm_config_path("anthropic").read_text(encoding="utf-8"))
    windows = {
        entry["model_name"]: (entry.get("model_info") or {}).get("max_input_tokens")
        for entry in payload["model_list"]
    }

    assert windows.pop("embedding") is None
    assert set(windows.values()) == {1_000_000}


@pytest.mark.parametrize(
    ("status_code", "body", "expected"),
    [
        (400, "This model's maximum context length is 8192 tokens.", True),
        (400, b'{"error": {"code": "context_length_exceeded"}}', True),
        (400, {"error": {"message": "prompt is too long: 215000 tokens > 200000 maximum"}}, True),
        (400, "Input is too long for requested model.", True),
        (413, "Request exceeds the context window of this model", True),
        (400, LONG_OVERFLOW, True),
        (400, "Invalid tool schema", False),
        (400, None, False),
        (429, THROTTLED, False),
        (429, "prompt is too long", False),
        (500, "context length", False),
    ],
)
def test_is_context_overflow(status_code, body, expected):
    assert is_context_overflow(status_code, body) is expected


def test_litellm_context_window_error_is_translated(monkeypatch, tmp_path):
    original = litellm.ContextWindowExceededError("Request too large", "default-model", "openai")
    client = _direct_client(monkeypatch, tmp_path, original)

    with pytest.raises(LLMContextWindowError) as exc_info:
        client("Hello?")

    assert exc_info.value.status_code == 400
    assert exc_info.value.alias == "default"
    assert exc_info.value.__cause__ is original


@pytest.mark.asyncio
async def test_async_direct_overflow_body_is_recognised_before_clipping(monkeypatch, tmp_path):
    async def fake_acompletion(**kwargs):
        raise _FakeLiteLLMError("litellm.BadRequestError", 400, LONG_OVERFLOW)

    monkeypatch.setattr(litellm, "acompletion", fake_acompletion)
    client = AsyncLLMClient(config=_config(tmp_path))

    with pytest.raises(LLMContextWindowError) as exc_info:
        await client("Hello?")

    # The literal of REQ-005-20, not the constant: a changed constant must fail here.
    assert len(exc_info.value.detail) == MAX_DETAIL_CHARS == 300
    assert "prompt is too long" not in exc_info.value.detail
    await client.aclose()


def test_proxy_overflow_body_is_recognised_before_clipping(tmp_path):
    client = _proxy_client(tmp_path, 400, LONG_OVERFLOW)

    with pytest.raises(LLMContextWindowError) as exc_info:
        client("Hello?")

    assert len(exc_info.value.detail) == MAX_DETAIL_CHARS == 300
    assert exc_info.value.endpoint == "http://proxy/v1/chat/completions"


def test_throttling_is_not_a_context_window_error(monkeypatch, tmp_path):
    direct = _direct_client(monkeypatch, tmp_path, _FakeLiteLLMError(THROTTLED, 429, THROTTLED))
    proxy = _proxy_client(tmp_path, 429, THROTTLED)

    for client in (direct, proxy):
        with pytest.raises(LLMProviderError) as exc_info:
            client("Hello?")
        assert not isinstance(exc_info.value, LLMContextWindowError)
        assert exc_info.value.status_code == 429


def test_other_bad_requests_stay_plain_provider_errors(tmp_path):
    with pytest.raises(LLMProviderError) as exc_info:
        _proxy_client(tmp_path, 400, "Invalid tool schema")("Hello?")

    assert not isinstance(exc_info.value, LLMContextWindowError)
