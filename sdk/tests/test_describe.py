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

"""Tests for the agent manifest and `python -m prometheus_api.agent.describe`."""

import json
import os
import runpy
import subprocess
import sys
import textwrap
from pathlib import Path

import pytest
import uvicorn
from pydantic import ValidationError
from starlette.testclient import TestClient

from prometheus_api.agent import PrometheusAgent
from prometheus_api.agent import describe
from prometheus_api.agent.manifest import (
    AgentManifest,
    ManifestDeclaration,
    build_manifest,
    manifest_json_schema,
)

# The example in platform/docs/design/agent-registration.md, section 4.
DESIGN_EXAMPLE = {
    "manifest_version": 1,
    "agent_name": "corrosion-agent",
    "scopes": ["shared", "user", "conversation"],
    "services": [{"service_type": "deeplynx", "actions": ["read_artifact"]}],
    "accepts_tags": ["sensitive"],
    "egress": ["api.anthropic.com:443"],
    "cache": {"size": "10Gi"},
    "resources": {"requests": {"cpu": "250m", "memory": "512Mi"}},
}

CARD = {
    "name": "Sample Test Agent",
    "description": "An agent for the describe tests.",
    # A legacy top-level address, which the SDK and describe both drop.
    "url": "http://somewhere-else:9999",
    "skills": [
        {
            "id": "do_thing",
            "name": "Do Thing",
            "description": "Does the thing.",
            "requires_approval": True,
            "inputSchema": {"type": "object", "properties": {"x": {"type": "string"}}},
        }
    ],
}

PLAIN_AGENT = """
    from prometheus_api.agent import PrometheusAgent

    class SampleAgent(PrometheusAgent):
        async def _execute(self, params, context, event_queue):
            return {}

    if __name__ == "__main__":
        SampleAgent(agent_name="Sample").run()
"""

# An entry point that serves the agent itself, as agents written before run() did.
SERVING_AGENT = """
    import os

    import uvicorn
    from prometheus_api.agent import PrometheusAgent

    class SampleAgent(PrometheusAgent):
        async def _execute(self, params, context, event_queue):
            return {}

    if __name__ == "__main__":
        app = SampleAgent(agent_name="Sample").build_app()
        uvicorn.run(app)
"""

DECLARING_AGENT = """
    from prometheus_api.agent import PrometheusAgent
    from prometheus_api.agent.manifest import ManifestDeclaration

    class SampleAgent(PrometheusAgent):
        manifest = ManifestDeclaration(
            agent_name="sample",
            scopes=["user", "conversation"],
            services=[{"service_type": "deeplynx", "actions": ["read_artifact"]}],
            accepts_tags=["sensitive"],
            egress=["api.example.com:443"],
            cache={"size": "10Gi"},
            resources={"requests": {"cpu": "250m"}},
        )

        def __init__(self):
            super().__init__(agent_name="Sample")
            self.add_http_endpoint("/api/extra", self.extra, endpoint_id="extra")

        async def extra(self, request):
            return None

        async def _execute(self, params, context, event_queue):
            return {}

    if __name__ == "__main__":
        SampleAgent().run()
"""


def write_agent(directory: Path, source: str, card: dict | None = CARD) -> Path:
    """Write an agent directory as an image has it and return its entry point."""
    directory.mkdir(parents=True, exist_ok=True)
    entry = directory / "agent.py"
    entry.write_text(textwrap.dedent(source), encoding="utf-8")
    if card is not None:
        (directory / "agent_card.json").write_text(json.dumps(card), encoding="utf-8")
    return entry


def read_description(out: Path) -> tuple[dict, dict]:
    return (
        json.loads((out / "card.json").read_text(encoding="utf-8")),
        json.loads((out / "manifest.json").read_text(encoding="utf-8")),
    )


class TestManifest:
    """REQ-008-16, REQ-008-17: the manifest model, its defaults and its schema."""

    def test_defaults_describe_an_agent_as_it_runs_today(self):
        manifest = build_manifest(None, default_agent_name="my-agent")

        assert manifest.to_json_dict() == {
            "manifest_version": 1,
            "agent_name": "my-agent",
            "scopes": ["shared"],
            "services": [],
            "accepts_tags": [],
            "egress": [],
        }

    def test_design_example_is_valid_and_unchanged_by_a_round_trip(self):
        assert AgentManifest.model_validate(DESIGN_EXAMPLE).to_json_dict() == DESIGN_EXAMPLE

    def test_declared_name_wins_over_the_default(self):
        manifest = build_manifest(
            ManifestDeclaration(agent_name="declared"), default_agent_name="from-card"
        )

        assert manifest.agent_name == "declared"

    def test_mapping_declaration_is_validated_like_the_model(self):
        manifest = build_manifest(
            {"scopes": ["user"], "egress": ["a.example:443"]}, default_agent_name="a"
        )

        assert (manifest.scopes, manifest.egress) == (["user"], ["a.example:443"])
        with pytest.raises(ValidationError, match="scopes"):
            build_manifest({"scopes": ["tenant"]}, default_agent_name="a")

    @pytest.mark.parametrize(
        ("declaration", "kind"),
        [
            (5, "int"),
            (["shared"], "list"),
            ("shared", "str"),
            (ManifestDeclaration, "ModelMetaclass"),
        ],
    )
    def test_declaration_of_another_type_is_rejected_by_name(self, declaration, kind):
        with pytest.raises(ValueError) as error:
            build_manifest(declaration, default_agent_name="a")

        message = str(error.value)
        assert (
            f'the agent\'s "manifest" attribute is a {kind}, not a ManifestDeclaration' in message
        )
        assert "rename the attribute if the agent uses it for something else" in message

    def test_mapping_with_the_agents_own_fields_says_the_name_is_taken(self):
        """An agent written before 0.21.0 that kept its own data in `manifest`."""
        own = {"weights": "model.bin", "scope": "user", 3: "three"}

        with pytest.raises(ValueError) as error:
            build_manifest(own, default_agent_name="a")

        message = str(error.value)
        assert "has fields a manifest does not have: 3, scope, weights." in message
        assert "Since SDK 0.21.0 the SDK reads that attribute" in message
        assert not isinstance(error.value, ValidationError)

    def test_bad_value_in_a_known_field_does_not_suggest_a_rename(self):
        with pytest.raises(ValidationError) as error:
            build_manifest({"scopes": ["tenant"]}, default_agent_name="a")

        assert "rename" not in str(error.value)

    @pytest.mark.parametrize(
        "change",
        [
            {"manifest_version": 2},
            {"scopes": ["shared", "tenant"]},
            {"scopes": []},
            {"agent_name": "Not A Label"},
            {"agent_name": "under_score"},
            {"egress": ["https://api.example.com"]},
            {"egress": ["api.example.com"]},
            # The platform chooses the port, so the manifest has none.
            {"port": 8000},
            {"egress": ["api.example.com:0"]},
            {"egress": ["api.example.com:99999"]},
            {"egress": ["api..example.com:443"]},
            {"egress": ["-api.example.com:443"]},
            {"egress": ["api.example.com:443\n"]},
            {"egress": ["a" * 64 + ".example.com:443"]},
            {"egress": [".".join(["a" * 63] * 4) + ":443"]},
            {"egress": [f"host{n}.example.com:443" for n in range(33)]},
            # The platform chooses where the cache is mounted.
            {"cache": {"mount_path": "/models", "size": "1Gi"}},
            {"cache": {"size": "lots"}},
            {"cache": {"size": "1Gi; rm -rf /"}},
            {"cache": {"size": "-1Gi"}},
            {"cache": {}},
            {"resources": {"requests": {"cpu": "-5"}}},
            {"resources": {"requests": {"cpu\nmemory": "1"}}},
            {"services": [{"actions": ["read_artifact"]}]},
            {"services": [{"service_type": "deep lynx"}]},
            {"services": [{"service_type": "deeplynx", "actions": ["read\nartifact"]}]},
            {"services": [{"service_type": "s" * 64}]},
            {"accepts_tags": [""]},
            {"accepts_tags": ["t" * 64]},
            {"accepts_tags": [f"tag{n}" for n in range(33)]},
            {"manifest_version": True},
            {"surprise": True},
        ],
        ids=lambda change: (next(iter(change)) + "=" + json.dumps(next(iter(change.values()))))[
            :60
        ],
    )
    def test_invalid_manifest_is_rejected(self, change):
        with pytest.raises(ValidationError):
            AgentManifest.model_validate({**DESIGN_EXAMPLE, **change})

    @pytest.mark.parametrize(
        "change",
        [
            {"egress": ["api.example.com:1", "xn--bcher-kva.example:65535", "10.0.0.7:443"]},
            {"egress": [".".join(["a" * 63] * 3) + ":443"]},
            {"cache": {"size": "500Mi"}},
            {"cache": {"size": "0.5"}},
            {"resources": {"requests": {"cpu": "2", "nvidia.com/gpu": "1"}}},
            {"services": [{"service_type": "deeplynx", "actions": ["read_artifact", "a.b:c-d"]}]},
            {"accepts_tags": [f"tag{n}" for n in range(32)]},
        ],
        ids=lambda change: (next(iter(change)) + "=" + json.dumps(next(iter(change.values()))))[
            :60
        ],
    )
    def test_valid_manifest_values_are_accepted(self, change):
        manifest = {**DESIGN_EXAMPLE, **change}

        assert AgentManifest.model_validate(manifest).to_json_dict() == manifest

    def test_default_name_that_is_not_a_label_is_rejected(self):
        with pytest.raises(ValueError) as error:
            build_manifest(None, default_agent_name="my_agent_(v2)")

        # Where the name came from, and both ways to fix it.
        message = str(error.value)
        assert "'my_agent_(v2)' is not valid" in message
        assert "name on the agent's card" in message
        assert "Rename the card" in message
        assert 'manifest = ManifestDeclaration(agent_name="my-agent")' in message

    def test_declared_name_replaces_a_default_that_is_not_a_label(self):
        manifest = build_manifest({"agent_name": "weld-inspector"}, default_agent_name="weld_3.0")

        assert manifest.agent_name == "weld-inspector"

    def test_agent_builds_its_manifest_before_its_card_is_loaded(self, tmp_path):
        """A caller other than describe gets the name from the card, loaded on demand."""
        card_path = tmp_path / "agent_card.json"
        card_path.write_text(json.dumps(CARD), encoding="utf-8")

        class SampleAgent(PrometheusAgent):
            manifest = {"scopes": ["user"]}

            async def _execute(self, params, context, event_queue):
                return {}

        agent = SampleAgent(agent_name="Sample", agent_card_path=str(card_path))
        assert agent.agent_card is None

        manifest = agent.build_manifest()

        assert manifest.agent_name == "sample-test-agent"
        assert manifest.scopes == ["user"]
        assert agent.agent_card is not None

    def test_json_schema_names_every_field_and_forbids_others(self):
        schema = manifest_json_schema()

        assert set(schema["properties"]) == set(DESIGN_EXAMPLE)
        assert schema["additionalProperties"] is False
        assert schema["properties"]["manifest_version"]["const"] == 1
        assert "agent_name" in schema["required"]


class TestDescribe:
    """REQ-008-18, REQ-008-19, REQ-008-20, BEH-008-04: the describe command."""

    def test_agent_without_declarations_gets_its_card_and_the_default_manifest(self, tmp_path):
        entry = write_agent(tmp_path / "app", PLAIN_AGENT)
        out = tmp_path / "out"

        assert describe.main(["--entry", str(entry), "--out", str(out)]) == 0

        card, manifest = read_description(out)
        assert sorted(path.name for path in out.iterdir()) == ["card.json", "manifest.json"]
        assert manifest == {
            "manifest_version": 1,
            "agent_name": "sample-test-agent",
            "scopes": ["shared"],
            "services": [],
            "accepts_tags": [],
            "egress": [],
        }
        assert card["name"] == "Sample Test Agent"
        # Prometheus extensions survive, as on the card the agent serves.
        assert card["skills"][0]["requires_approval"] is True
        assert card["skills"][0]["inputSchema"]["properties"] == {"x": {"type": "string"}}

    def test_card_has_no_address(self, tmp_path, monkeypatch):
        monkeypatch.setenv("EXTERNAL_AGENT_URL", "http://build-host:8000")
        entry = write_agent(tmp_path / "app", PLAIN_AGENT)
        out = tmp_path / "out"

        assert describe.main(["--entry", str(entry), "--out", str(out)]) == 0

        card, _ = read_description(out)
        assert "url" not in card
        assert card["supportedInterfaces"] == [
            {"protocolBinding": "JSONRPC", "protocolVersion": "1.0"}
        ]
        assert "build-host" not in json.dumps(card)

    def test_other_interfaces_keep_their_configured_address(self, tmp_path):
        card = {
            **CARD,
            "supportedInterfaces": [
                {"protocolBinding": "GRPC", "url": "grpc://sample:50051", "protocolVersion": "1.0"}
            ],
        }
        entry = write_agent(tmp_path / "app", PLAIN_AGENT, card)
        out = tmp_path / "out"

        assert describe.main(["--entry", str(entry), "--out", str(out)]) == 0

        interfaces = {
            item["protocolBinding"]: item.get("url")
            for item in read_description(out)[0]["supportedInterfaces"]
        }
        assert interfaces == {"JSONRPC": None, "GRPC": "grpc://sample:50051"}

    def test_declarations_and_custom_endpoints_are_written(self, tmp_path):
        entry = write_agent(tmp_path / "app", DECLARING_AGENT)
        out = tmp_path / "out"

        assert describe.main(["--entry", str(entry), "--out", str(out)]) == 0

        card, manifest = read_description(out)
        assert manifest == {
            "manifest_version": 1,
            "agent_name": "sample",
            "scopes": ["user", "conversation"],
            "services": [{"service_type": "deeplynx", "actions": ["read_artifact"]}],
            "accepts_tags": ["sensitive"],
            "egress": ["api.example.com:443"],
            "cache": {"size": "10Gi"},
            "resources": {"requests": {"cpu": "250m"}},
        }
        assert AgentManifest.model_validate(manifest).to_json_dict() == manifest
        assert [endpoint["id"] for endpoint in card["endpoints"]] == ["extra"]

    @pytest.mark.parametrize("agent_port", [None, "9000"])
    def test_agent_that_passes_run_the_platform_port_is_described(
        self, tmp_path, monkeypatch, agent_port
    ):
        """The platform sets AGENT_PORT; an agent may read it and pass it on."""
        if agent_port is None:
            monkeypatch.delenv("AGENT_PORT", raising=False)
        else:
            monkeypatch.setenv("AGENT_PORT", agent_port)
        source = "import os\n" + textwrap.dedent(PLAIN_AGENT).replace(
            ".run()", '.run(port=int(os.getenv("AGENT_PORT", "8000")))'
        )
        entry = write_agent(tmp_path / "app", source)
        out = tmp_path / "out"

        assert describe.main(["--entry", str(entry), "--out", str(out)]) == 0

        assert "port" not in read_description(out)[1]

    @pytest.mark.parametrize(
        "serve",
        [
            "uvicorn.run(app)",
            'uvicorn.run(app, host="0.0.0.0", port=8000)',
            'uvicorn.run(app, port=int(os.getenv("AGENT_PORT", "8000")))',
        ],
    )
    def test_agent_that_serves_its_own_app_is_described_without_a_secret(
        self, tmp_path, monkeypatch, capsys, serve
    ):
        """uvicorn.run(agent.build_app()) keeps working: no run() and no AGENT_SECRET needed."""
        monkeypatch.delenv("AGENT_SECRET", raising=False)
        monkeypatch.delenv("AGENT_SECRET_REQUIRED", raising=False)
        monkeypatch.delenv("AGENT_PORT", raising=False)
        source = SERVING_AGENT.replace("uvicorn.run(app)", serve)
        served = write_agent(tmp_path / "served", source)
        ran = write_agent(tmp_path / "ran", PLAIN_AGENT)

        assert describe.main(["--entry", str(served), "--out", str(tmp_path / "a")]) == 0
        assert describe.main(["--entry", str(ran), "--out", str(tmp_path / "b")]) == 0

        assert "AGENT_SECRET" not in capsys.readouterr().err
        # The same agent, started either way, has the same description.
        assert read_description(tmp_path / "a") == read_description(tmp_path / "b")

    def test_serving_its_own_app_follows_the_platform_port(self, tmp_path, monkeypatch):
        monkeypatch.setenv("AGENT_PORT", "9100")
        fixed = write_agent(tmp_path / "fixed", SERVING_AGENT)
        follows = write_agent(
            tmp_path / "follows",
            SERVING_AGENT.replace(
                "uvicorn.run(app)", 'uvicorn.run(app, port=int(os.environ["AGENT_PORT"]))'
            ),
        )

        # uvicorn's own default of 8000 is not the platform's port here.
        assert describe.main(["--entry", str(fixed), "--out", str(tmp_path / "a")]) == 1
        assert describe.main(["--entry", str(follows), "--out", str(tmp_path / "b")]) == 0

    def test_an_app_built_outside_describe_still_needs_its_secret(self, tmp_path, monkeypatch):
        """describe skips authentication only while it runs the entry point."""
        monkeypatch.delenv("AGENT_SECRET", raising=False)
        monkeypatch.delenv("AGENT_SECRET_REQUIRED", raising=False)
        build_app_before = PrometheusAgent.build_app
        auth_before = PrometheusAgent._configure_auth

        agent = describe.load_agent(write_agent(tmp_path / "app", SERVING_AGENT))

        assert PrometheusAgent.build_app is build_app_before
        assert PrometheusAgent._configure_auth is auth_before
        with pytest.raises(RuntimeError, match="AGENT_SECRET is not set"):
            agent._configure_auth(object())

    def test_card_is_the_card_the_built_app_serves(self, tmp_path, monkeypatch):
        """Endpoints from __init__ and from configure_app() are both on the served card."""
        source = textwrap.dedent(DECLARING_AGENT).replace(
            "    async def extra(self, request):",
            "    def configure_app(self, app):\n"
            '        self.add_http_endpoint("/api/late", self.extra, endpoint_id="late")\n\n'
            "    async def extra(self, request):",
        )
        entry = write_agent(tmp_path / "app", source)
        out = tmp_path / "out"
        apps = []
        assemble = PrometheusAgent._assemble_app

        def keep_app(self, **kwargs):
            apps.append(assemble(self, **kwargs))
            return apps[-1]

        monkeypatch.setattr(PrometheusAgent, "_assemble_app", keep_app)

        assert describe.main(["--entry", str(entry), "--out", str(out)]) == 0
        card = read_description(out)[0]
        # The app describe built, asked for its card the way the orchestrator asks.
        (app,) = apps
        served = TestClient(app).get("/api/agent-card").json()

        assert [endpoint["id"] for endpoint in card["endpoints"]] == ["extra", "late"]
        served.pop("url", None)
        for interface in served["supportedInterfaces"]:
            interface.pop("url", None)
        assert card == served

    def test_app_that_cannot_be_built_fails_the_build(self, tmp_path, capsys):
        """What would stop the agent at startup stops the image build instead."""
        source = textwrap.dedent(PLAIN_AGENT).replace(
            "    async def _execute",
            "    def configure_app(self, app):\n"
            '        self.add_static_endpoint("/ui", "not-copied", endpoint_id="ui")\n\n'
            "    async def _execute",
        )
        entry = write_agent(tmp_path / "app", source)
        out = tmp_path / "out"

        assert describe.main(["--entry", str(entry), "--out", str(out)]) == 1

        assert "agent.py failed while loading" in capsys.readouterr().err
        assert not out.exists()

    def test_secrets_in_the_environment_stay_out_of_the_files_and_the_output(
        self, tmp_path, monkeypatch, capsys, caplog
    ):
        """The files go into the image and the output into the build log, which others read."""
        secrets = {
            "AGENT_SECRET": "sentinel-agent-secret",
            "DEEPLYNX_KEY": "sentinel-deeplynx-key",
            "DEEPLYNX_SECRET": "sentinel-deeplynx-secret",
            "DEEPLYNX_JWT_TOKEN": "sentinel-deeplynx-jwt",
            "REDIS_PASSWORD": "sentinel-redis-password",
        }
        for name, value in secrets.items():
            monkeypatch.setenv(name, value)
        entry = write_agent(tmp_path / "app", DECLARING_AGENT)
        out = tmp_path / "out"

        with caplog.at_level("DEBUG"):
            assert describe.main(["--entry", str(entry), "--out", str(out)]) == 0

        captured = capsys.readouterr()
        seen = {
            "card.json": (out / "card.json").read_text(encoding="utf-8"),
            "manifest.json": (out / "manifest.json").read_text(encoding="utf-8"),
            "stdout": captured.out,
            "stderr": captured.err,
            "log": "\n".join(record.getMessage() for record in caplog.records),
        }
        leaks = [
            (name, place)
            for name, value in secrets.items()
            for place, text in seen.items()
            if value in text
        ]
        assert leaks == []
        # The run did write output to look through.
        assert "describe: wrote" in seen["stdout"]

    def test_output_is_the_same_bytes_on_every_run(self, tmp_path):
        entry = write_agent(tmp_path / "app", DECLARING_AGENT)

        for name in ("first", "second"):
            assert describe.main(["--entry", str(entry), "--out", str(tmp_path / name)]) == 0

        for name in ("card.json", "manifest.json"):
            first = (tmp_path / "first" / name).read_bytes()
            assert first == (tmp_path / "second" / name).read_bytes()
            assert first.endswith(b"\n")

    def test_symlink_at_an_output_path_is_replaced_not_written_through(self, tmp_path):
        entry = write_agent(tmp_path / "app", PLAIN_AGENT)
        out = tmp_path / "out"
        out.mkdir()
        elsewhere = tmp_path / "elsewhere.txt"
        elsewhere.write_text("not the card", encoding="utf-8")
        (out / "card.json").symlink_to(elsewhere)

        assert describe.main(["--entry", str(entry), "--out", str(out)]) == 0

        assert elsewhere.read_text(encoding="utf-8") == "not the card"
        assert not (out / "card.json").is_symlink()
        assert read_description(out)[0]["name"] == "Sample Test Agent"

    def test_written_files_can_be_read_by_other_users(self, tmp_path):
        entry = write_agent(tmp_path / "app", PLAIN_AGENT)
        out = tmp_path / "out"

        assert describe.main(["--entry", str(entry), "--out", str(out)]) == 0

        for name in ("card.json", "manifest.json"):
            assert (out / name).stat().st_mode & 0o777 == 0o644

    def test_failed_second_write_leaves_no_file(self, tmp_path, monkeypatch):
        """A card without its manifest is never left for the platform to find."""
        agent = describe.load_agent(write_agent(tmp_path / "app", PLAIN_AGENT))
        out = tmp_path / "out"
        mkstemp = describe.tempfile.mkstemp

        def fail_on_manifest(*args, prefix, **kwargs):
            if "manifest" in prefix:
                raise OSError("no space left on device")
            return mkstemp(*args, prefix=prefix, **kwargs)

        monkeypatch.setattr(describe.tempfile, "mkstemp", fail_on_manifest)

        with pytest.raises(describe.DescribeError, match="no space left"):
            describe.write_description(agent, out)

        assert list(out.iterdir()) == []

    def test_failed_second_move_into_place_leaves_no_file(self, tmp_path):
        agent = describe.load_agent(write_agent(tmp_path / "app", PLAIN_AGENT))
        out = tmp_path / "out"
        # A file can't be moved onto a directory, so the second move fails after the first.
        (out / "manifest.json").mkdir(parents=True)

        with pytest.raises(describe.DescribeError, match="cannot write"):
            describe.write_description(agent, out)

        assert [path.name for path in out.iterdir()] == ["manifest.json"]
        assert (out / "manifest.json").is_dir()

    def test_output_directory_that_cannot_be_made_fails_with_one_line(self, tmp_path, capsys):
        """The default --out on a laptop: a message, not a traceback from the SDK."""
        entry = write_agent(tmp_path / "app", PLAIN_AGENT)
        blocker = tmp_path / "blocker"
        blocker.write_text("a file, where a directory is needed", encoding="utf-8")
        out = blocker / "agent"

        assert describe.main(["--entry", str(entry), "--out", str(out)]) == 1

        captured = capsys.readouterr()
        (line,) = captured.err.splitlines()
        assert line.startswith(f"describe: cannot write card.json and manifest.json to {out}: ")
        assert line.endswith("pass --out with a directory you can write to.")
        assert captured.out == ""

    def test_relative_entry_and_imports_beside_it_work(self, tmp_path, monkeypatch):
        app = tmp_path / "app"
        write_agent(
            app,
            """
            from helper import SampleAgent

            if __name__ == "__main__":
                SampleAgent(agent_name="Sample").run()
            """,
        )
        (app / "helper.py").write_text(
            textwrap.dedent(PLAIN_AGENT).split("if __name__")[0], encoding="utf-8"
        )
        monkeypatch.chdir(app)
        monkeypatch.delitem(sys.modules, "helper", raising=False)

        assert describe.main(["--out", str(tmp_path / "out")]) == 0
        assert read_description(tmp_path / "out")[1]["agent_name"] == "sample-test-agent"
        assert str(app) not in sys.path

    def test_the_agent_is_not_served_and_patches_are_undone(self, tmp_path, monkeypatch):
        run_before, uvicorn_run_before = PrometheusAgent.run, uvicorn.run
        entry = write_agent(tmp_path / "app", PLAIN_AGENT)
        # Building the app for serving needs AGENT_SECRET; describing it does not.
        monkeypatch.delenv("AGENT_SECRET", raising=False)
        monkeypatch.delenv("AGENT_SECRET_REQUIRED", raising=False)

        agent = describe.load_agent(entry)

        # The app was built, as at startup, and nothing served it.
        assert agent.executor is not None
        assert agent.agent_card is not None
        assert PrometheusAgent.run is run_before
        assert uvicorn.run is uvicorn_run_before

    @pytest.mark.parametrize(
        ("source", "card", "message"),
        [
            pytest.param(
                "from prometheus_api.agent import PrometheusAgent\n",
                CARD,
                "ended without calling PrometheusAgent.run()",
                id="never calls run",
            ),
            pytest.param(
                """
                import uvicorn
                if __name__ == "__main__":
                    uvicorn.run(object(), port=1)
                """,
                CARD,
                "started a server with an app that describe can't tie to an agent",
                id="serves an app that is not an agent's",
            ),
            pytest.param(
                SERVING_AGENT.replace("uvicorn.run(app)", "uvicorn.run(app, port=9000)"),
                CARD,
                "calls uvicorn.run(port=9000), but the platform chooses the port",
                id="serves itself on its own port",
            ),
            pytest.param(
                "raise RuntimeError('needs a credential')\n",
                CARD,
                "failed while loading: RuntimeError('needs a credential')",
                id="raises",
            ),
            pytest.param(
                "import sys\nsys.exit(3)\n",
                CARD,
                "exited (code 3) before PrometheusAgent.run()",
                id="exits",
            ),
            pytest.param(PLAIN_AGENT, None, "FileNotFoundError", id="no card"),
            pytest.param(
                PLAIN_AGENT.replace(".run()", ".run(port=9000)"),
                CARD,
                "calls run(port=9000), but the platform chooses the port",
                id="chooses its own port",
            ),
            pytest.param(
                PLAIN_AGENT,
                {**CARD, "name": "Bad_Name Agent"},
                "the agent name 'bad_name-agent' is not valid. It comes from the name on "
                "the agent's card",
                id="name is not a label",
            ),
            pytest.param(
                PLAIN_AGENT.replace(
                    "async def _execute",
                    "manifest = {'scopes': ['tenant']}\n        async def _execute",
                ),
                CARD,
                "the agent's manifest is not valid",
                id="bad declaration",
            ),
            pytest.param(
                PLAIN_AGENT.replace(
                    "async def _execute",
                    "manifest = 5\n        async def _execute",
                ),
                CARD,
                "the agent's manifest is not valid: the agent's \"manifest\" attribute is a int",
                id="declaration of another type",
            ),
            pytest.param(
                PLAIN_AGENT.replace(
                    "async def _execute",
                    "def __init__(self, **kwargs):\n"
                    "            super().__init__(**kwargs)\n"
                    "            self.manifest = {'weights': 'model.bin'}\n"
                    "        async def _execute",
                ),
                CARD,
                "has fields a manifest does not have: weights. Since SDK 0.21.0",
                id="agent keeps its own data in manifest",
            ),
        ],
    )
    def test_failure_writes_nothing_and_says_why(self, tmp_path, capsys, source, card, message):
        run_before, uvicorn_run_before = PrometheusAgent.run, uvicorn.run
        build_app_before = PrometheusAgent.build_app
        auth_before = PrometheusAgent._configure_auth
        entry = write_agent(tmp_path / "app", source, card)
        out = tmp_path / "out"

        assert describe.main(["--entry", str(entry), "--out", str(out)]) == 1

        assert message in capsys.readouterr().err
        assert not out.exists()
        assert PrometheusAgent.run is run_before
        assert uvicorn.run is uvicorn_run_before
        assert PrometheusAgent.build_app is build_app_before
        assert PrometheusAgent._configure_auth is auth_before

    def test_agent_that_writes_a_file_while_loading_fails_and_names_it(self, tmp_path, capsys):
        """Such a file would sit in the image layer that may hold only the description."""
        app = tmp_path / "app"
        source = (
            "from pathlib import Path\n"
            "here = Path(__file__).parent\n"
            "(here / 'data').mkdir()\n"
            "(here / 'data' / 'cache.db').write_text('made at import')\n"
            "card = here / 'agent_card.json'\n"
            "card.write_text(card.read_text() + ' ')\n"
            "(here / 'notes.txt').unlink()\n" + textwrap.dedent(PLAIN_AGENT)
        )
        entry = write_agent(app, source)
        (app / "notes.txt").write_text("removed at import", encoding="utf-8")
        out = tmp_path / "out"

        assert describe.main(["--entry", str(entry), "--out", str(out)]) == 1

        (line,) = capsys.readouterr().err.splitlines()
        assert f"agent.py created, changed or removed files in {app.resolve()}" in line
        assert f"loading: agent_card.json, {Path('data', 'cache.db')}, notes.txt. " in line
        assert "may hold only card.json and manifest.json" in line
        assert not out.exists()

    def test_many_written_files_are_counted_not_all_listed(self, tmp_path, capsys):
        source = (
            "from pathlib import Path\n"
            "for n in range(8):\n"
            "    (Path(__file__).parent / f'made-{n}.txt').write_text('x')\n"
            + textwrap.dedent(PLAIN_AGENT)
        )
        entry = write_agent(tmp_path / "app", source)

        assert describe.main(["--entry", str(entry), "--out", str(tmp_path / "out")]) == 1

        err = capsys.readouterr().err
        assert "made-4.txt (and 3 more). " in err
        assert "made-5.txt" not in err

    def test_output_directory_inside_the_agents_directory_is_not_counted(self, tmp_path):
        app = tmp_path / "app"
        entry = write_agent(app, PLAIN_AGENT)
        out = app / "description"

        # Twice: the second run finds the first run's files there, and replaces them.
        assert describe.main(["--entry", str(entry), "--out", str(out)]) == 0
        assert describe.main(["--entry", str(entry), "--out", str(out)]) == 0

        assert sorted(path.name for path in out.iterdir()) == ["card.json", "manifest.json"]

    def test_file_written_outside_the_agents_directory_is_not_seen(self, tmp_path):
        """The check is partial: the whole one lists the last layer of the built image."""
        elsewhere = tmp_path / "elsewhere.txt"
        source = (
            "from pathlib import Path\n"
            f"Path({str(elsewhere)!r}).write_text('x')\n" + textwrap.dedent(PLAIN_AGENT)
        )
        entry = write_agent(tmp_path / "app", source)

        assert describe.main(["--entry", str(entry), "--out", str(tmp_path / "out")]) == 0
        assert elsewhere.exists()

    def test_failure_in_the_agents_code_shows_where(self, tmp_path, capsys):
        """A missing COPY or a bug in a weights_loader is found from the build log alone."""
        app = tmp_path / "app"
        entry = write_agent(app, "import weights_loader\nweights_loader.load()\n")
        (app / "weights_loader.py").write_text(
            "def load():\n    open('/nonexistent/weights.bin')\n", encoding="utf-8"
        )

        assert describe.main(["--entry", str(entry), "--out", str(tmp_path / "out")]) == 1

        lines = capsys.readouterr().err.splitlines()
        assert lines[0] == "Traceback (most recent call last):"
        # The agent's frames, in order, and none of describe's or runpy's.
        files = [line.split('"')[1] for line in lines if line.startswith("  File ")]
        assert [Path(file).name for file in files] == ["agent.py", "weights_loader.py"]
        assert 'weights_loader.py", line 2, in load' in "\n".join(lines)
        assert "open('/nonexistent/weights.bin')" in "\n".join(lines)
        assert lines[-1].startswith("describe: agent.py failed while loading: FileNotFoundError")

    def test_failure_that_is_not_the_agents_code_has_no_traceback(self, tmp_path, capsys):
        entry = write_agent(tmp_path / "app", "import sys\nsys.exit(3)\n")

        assert describe.main(["--entry", str(entry), "--out", str(tmp_path / "out")]) == 1

        assert capsys.readouterr().err.splitlines() == [
            "describe: agent.py exited (code 3) before PrometheusAgent.run()"
        ]

    def test_missing_entry_point_fails(self, tmp_path, capsys):
        assert describe.main(["--entry", str(tmp_path / "agent.py"), "--out", str(tmp_path)]) == 1
        assert "entry point not found" in capsys.readouterr().err

    @pytest.mark.parametrize("source, code", [(PLAIN_AGENT, 0), ("raise RuntimeError('boom')", 1)])
    def test_running_the_module_exits_with_the_result_of_main(
        self, tmp_path, monkeypatch, source, code
    ):
        """`python -m prometheus_api.agent.describe` passes main()'s result to the shell."""
        entry = write_agent(tmp_path / "app", source)
        out = tmp_path / "out"
        monkeypatch.setattr(sys, "argv", ["describe", "--entry", str(entry), "--out", str(out)])
        # runpy runs a fresh copy of the module; drop the imported one so it doesn't warn.
        monkeypatch.delitem(sys.modules, "prometheus_api.agent.describe")

        with pytest.raises(SystemExit) as exit_info:
            runpy.run_module("prometheus_api.agent.describe", run_name="__main__")

        assert exit_info.value.code == code
        assert out.exists() == (code == 0)

    def test_command_runs_with_an_empty_environment_and_leaves_no_other_file(self, tmp_path):
        """The Dockerfile line itself: no credentials, no registry, no Redis."""
        app = tmp_path / "app"
        write_agent(app, PLAIN_AGENT)
        out = tmp_path / "out"
        sdk_root = Path(__file__).resolve().parents[1]

        result = subprocess.run(
            [sys.executable, "-m", "prometheus_api.agent.describe", "--out", str(out)],
            cwd=app,
            env={"PATH": os.environ.get("PATH", ""), "PYTHONPATH": str(sdk_root)},
            capture_output=True,
            text=True,
            timeout=120,
        )

        assert result.returncode == 0, result.stderr
        # Python warns when `-m` runs a module that the package already imported.
        assert "RuntimeWarning" not in result.stderr
        assert sorted(path.name for path in out.iterdir()) == ["card.json", "manifest.json"]
        assert sorted(path.name for path in app.iterdir()) == ["agent.py", "agent_card.json"]

    def test_importing_the_agent_package_does_not_import_describe(self):
        """describe runs with `python -m`, so the package must not import it first."""
        sdk_root = Path(__file__).resolve().parents[1]
        code = (
            "import sys, prometheus_api.agent\n"
            "print('prometheus_api.agent.describe' in sys.modules)\n"
        )

        result = subprocess.run(
            [sys.executable, "-c", code],
            env={"PATH": os.environ.get("PATH", ""), "PYTHONPATH": str(sdk_root)},
            capture_output=True,
            text=True,
            timeout=120,
        )

        assert result.returncode == 0, result.stderr
        assert result.stdout.strip() == "False"
