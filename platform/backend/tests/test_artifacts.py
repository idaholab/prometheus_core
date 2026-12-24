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

"""Offline tests for artifact classification + the content proxy (task 07).

The classifier tests exercise ``classify_render_hint`` across json_type / tags /
mime / extension precedence. The router tests drive ``GET /api/artifacts/{id}/content``
against a ``TestClient`` with a seeded session catalog and ``uri_resolver`` stubbed —
no live agent, DeepLynx, or network. The auth/200 cases also prove the router is
mounted in ``app/main.py``.
"""

import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import uri_resolver
from app.services.artifacts import (
    artifact_download_payload,
    artifact_identity,
    classify_render_hint,
    to_artifact_meta,
)


# --------------------------------------------------------------------------- #
# classify_render_hint — precedence: json_type → tags → mime → extension
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    "artifact,expected",
    [
        ({"json_type": "prometheus.thermal_analysis.result.v1"}, "thermal"),
        ({"tags": ["ifc"]}, "ifc"),
        ({"tags": ["exodus"]}, "mesh"),
        ({"tags": ["stl"]}, "mesh"),
        ({"tags": ["citation"]}, "reference"),
        ({"tags": ["data"]}, "json"),  # tag alias maps to the json viewer kind
        ({"mime_type": "model/ifc"}, "ifc"),
        ({"mime_type": "application/exodus"}, "mesh"),
        ({"mime_type": "application/x-netcdf"}, "mesh"),  # T-6: exodus container MIME
        ({"mime_type": "application/x-hdf5"}, "mesh"),  # T-6: exodus container MIME
        ({"mime_type": "model/stl"}, "mesh"),
        # A-2: a specific MIME outranks a generic tag…
        ({"tags": ["data"], "mime_type": "application/pdf"}, "pdf"),
        # …but a specific tag outranks a *generic* download MIME.
        ({"tags": ["exodus"], "mime_type": "application/octet-stream"}, "mesh"),
        ({"mime_type": "text/x-mermaid"}, "mermaid"),
        ({"mime_type": "application/pdf"}, "pdf"),
        ({"mime_type": "application/json"}, "json"),
        ({"mime_type": "text/csv"}, "table"),  # A-9: not the JSONViewer; the table viewer
        ({"mime_type": "application/csv"}, "table"),
        ({"mime_type": "text/tab-separated-values"}, "table"),
        ({"mime_type": "text/csv; charset=utf-8"}, "table"),
        ({"name": "results.csv"}, "table"),
        ({"name": "results.TSV"}, "table"),
        ({"mime_type": "text/plain", "name": "results.csv"}, "table"),  # mislabeled CSV
        ({"mime_type": "text/markdown", "name": "results.tsv"}, "table"),
        ({"mime_type": "text/csv", "tags": ["data"]}, "table"),  # MIME outranks the tag
        ({"mime_type": "image/png"}, "image"),
        ({"mime_type": "image/svg+xml"}, "image"),  # SVG folds into image (React)
        ({"mime_type": "application/octet-stream"}, "file"),
        ({"mime_type": "text/markdown"}, "report"),  # A-1: rendered inline, not downloaded
        ({"mime_type": "text/plain"}, "report"),  # A-1: old app rendered plain text inline too
        ({"mime_type": "application/yaml"}, "code"),
        ({"mime_type": "application/x-yaml"}, "code"),
        ({"mime_type": "text/yaml"}, "code"),
        ({"mime_type": "text/x-yaml"}, "code"),
        ({"name": "config.yaml"}, "code"),  # extension fallback
        ({"name": "config.yml"}, "code"),  # extension fallback
        # text/plain + a .yaml/.yml name still gets the source viewer, not Markdown.
        ({"mime_type": "text/plain", "name": "config.yaml"}, "code"),
        ({"mime_type": "text/x-moose"}, "code"),  # vendor MIME, no registered IANA type
        ({"name": "input.i"}, "code"),  # MOOSE input extension fallback
        # text/plain + a .i name still gets the source viewer, not Markdown.
        ({"mime_type": "text/plain", "name": "input.i"}, "code"),
        # More source / config languages: MIME, extension, and whole-file-name routes.
        ({"mime_type": "text/x-python"}, "code"),
        ({"mime_type": "application/toml"}, "code"),
        ({"mime_type": "application/xml"}, "code"),
        ({"mime_type": "text/xml"}, "code"),
        ({"mime_type": "text/x-c++src"}, "code"),
        ({"mime_type": "text/x-fortran"}, "code"),
        ({"mime_type": "application/x-sh"}, "code"),
        ({"mime_type": "application/sql"}, "code"),
        ({"mime_type": "text/x-diff"}, "code"),
        ({"name": "solver.py"}, "code"),
        ({"name": "pyproject.toml"}, "code"),
        ({"name": "mesh.xdmf"}, "code"),
        ({"name": "kernel.F90"}, "code"),  # extension match is case-insensitive
        ({"name": "main.cpp"}, "code"),
        ({"name": "run.sh"}, "code"),
        ({"name": "fix.patch"}, "code"),
        ({"name": "app.tsx"}, "code"),
        ({"name": "settings.jsonc"}, "code"),
        ({"name": "Dockerfile"}, "code"),
        ({"name": "Makefile"}, "code"),
        ({"name": "CMakeLists.txt"}, "code"),  # basename beats the generic .txt extension
        ({"mime_type": "text/plain", "name": "CMakeLists.txt"}, "code"),
        ({"mime_type": "text/plain", "name": "solver.py"}, "code"),
        ({"name": "run.log"}, "code"),  # bare .log / .txt names fall back to the source viewer
        ({"name": "notes.txt"}, "code"),
        # …but they must not capture ordinary text replies: agent text parts default to
        # the name "artifact.txt" with a text/plain or text/markdown MIME.
        ({"mime_type": "text/plain", "name": "artifact.txt"}, "report"),
        ({"mime_type": "text/markdown", "name": "notes.txt"}, "report"),
        # A non-source extension keeps report too: only code/table names override the MIME.
        ({"mime_type": "text/plain", "name": "scan.pdf"}, "report"),
        # JSON keeps the interactive tree viewer.
        ({"name": "data.json"}, "json"),
        ({"mime_type": "application/json", "name": "data.json"}, "json"),
        ({"name": "model.inp"}, "file"),  # .inp is ambiguous (Abaqus/MCNP/etc.) — stays a download
        ({"mime_type": "model/step"}, "cad"),  # STEP → the in-browser CAD viewer
        ({"mime_type": "application/step"}, "cad"),
        ({"mime_type": "application/x-step"}, "cad"),
        ({"mime_type": "model/iges"}, "cad"),
        ({"mime_type": "model/x-brep"}, "cad"),
        ({"mime_type": "application/iges"}, "cad"),
        ({"mime_type": "application/octet-stream", "name": "part.igs"}, "cad"),  # generic MIME → extension
        # STEP-XML and zipped STEP: the CAD viewer reads neither, so they stay a download…
        ({"mime_type": "model/step+xml"}, "file"),
        ({"mime_type": "model/step+zip"}, "file"),
        # …even under a .step name: the specific MIME wins over the extension.
        ({"mime_type": "model/step+xml", "name": "assembly.step"}, "file"),
        ({"mime_type": "application/step+xml", "name": "assembly.step"}, "file"),
        ({"mime_type": "application/step+zip", "name": "assembly.step"}, "file"),
        # A CAD name under an unrelated specific MIME is not cad: the viewer route would serve
        # the bytes inline under that MIME (SEC-1), so it keeps the download hint.
        ({"mime_type": "text/xsl", "name": "evil.step"}, "unknown"),
        # A tag alone never makes cad: step/iges/brep/cad are not routing tags…
        ({"name": "bracket", "tags": ["step"]}, "unknown"),
        ({"name": "bracket", "tags": ["iges"]}, "unknown"),
        ({"name": "bracket", "tags": ["brep"]}, "unknown"),
        ({"name": "bracket", "tags": ["cad"]}, "unknown"),
        ({"name": "notes.md", "tags": ["step"]}, "report"),
        # …so a mesh or an IFC model tagged cad keeps its own viewer.
        ({"name": "m.stl", "tags": ["cad"]}, "mesh"),
        ({"name": "h.ifc", "tags": ["cad"]}, "ifc"),
        ({"mime_type": "application/x-ipynb+json"}, "file"),  # notebook → downloadable file
        ({"name": "analysis.ipynb"}, "file"),  # notebook extension fallback
        ({"uri": "deeplynx://x/items/1", "name": "model.ifc"}, "ifc"),  # extension fallback
        ({"name": "report.pdf"}, "pdf"),
        ({"name": "notes.md"}, "report"),  # A-1: markdown extension fallback
        ({"name": "mesh.exo"}, "mesh"),
        ({"json_body": {"k": "v"}}, "json"),  # inline JSON, no other signal
        ({"mime_type": "application/x-whatever"}, "unknown"),
        ({}, "unknown"),
    ],
)
def test_classify_render_hint(artifact, expected):
    assert classify_render_hint(artifact) == expected


@pytest.mark.parametrize("extension", [".stp", ".step", ".igs", ".iges", ".brep", ".brp"])
@pytest.mark.parametrize(
    "mime,expected",
    [
        (None, "cad"),
        ("application/octet-stream", "cad"),
        ("binary/octet-stream", "cad"),
        ("text/plain", "cad"),  # an ASCII STEP/IGES file stored as plain text
        ("text/markdown", "cad"),
        ("text/xsl", "unknown"),  # a specific MIME the classifier does not know: no viewer
    ],
    ids=["no-mime", "octet-stream", "binary-octet-stream", "text-plain", "text-markdown", "text-xsl"],
)
def test_cad_extension_decides_only_under_a_generic_or_text_mime(extension, mime, expected):
    artifact = {"name": f"part{extension}"}
    if mime is not None:
        artifact["mime_type"] = mime
    assert classify_render_hint(artifact) == expected


def test_json_type_beats_mime():
    # A thermal result mislabeled with a generic MIME still routes to the viewer.
    artifact = {"json_type": "prometheus.thermal_analysis.result.v1", "mime_type": "application/json"}
    assert classify_render_hint(artifact) == "thermal"


def test_mime_normalized_with_charset_param():
    assert classify_render_hint({"mime_type": "application/pdf; charset=binary"}) == "pdf"


def test_to_artifact_meta_carries_hint_and_skips_conversation_message():
    meta = to_artifact_meta(
        {"artifact_id": "a1", "name": "r.pdf", "mime_type": "application/pdf"}, conversation_id="c1"
    )
    assert meta is not None and meta.render_hint == "pdf"

    assert to_artifact_meta({"name": "conversation_message"}, conversation_id="c1") is None
    assert to_artifact_meta({"metadata": {"kind": "conversation_message"}}, conversation_id="c1") is None


def test_to_artifact_meta_populates_citation_for_reference(monkeypatch):
    # CON-1: reference artifacts carry source/section/page from metadata onto the wire.
    meta = to_artifact_meta(
        {
            "artifact_id": "ref1",
            "tags": ["reference"],
            "metadata": {"source": "ASME BPVC", "section": "II-D", "page": 42},
        },
        conversation_id="c1",
    )
    assert meta is not None and meta.render_hint == "reference"
    assert meta.citation is not None
    assert meta.citation.source == "ASME BPVC"
    assert meta.citation.section == "II-D"
    assert meta.citation.page == "42"  # coerced to str


def test_to_artifact_meta_citation_absent_when_no_metadata():
    meta = to_artifact_meta({"artifact_id": "a1", "mime_type": "application/pdf"}, conversation_id="c1")
    assert meta is not None and meta.citation is None


# --------------------------------------------------------------------------- #
# artifact_download_payload — inline serialization
# --------------------------------------------------------------------------- #


def test_download_payload_json_body():
    content, ext, mime = artifact_download_payload({"json_body": {"a": 1}})
    assert ext == ".json" and mime == "application/json"
    assert b'"a": 1' in content


def test_download_payload_markdown_extension_ignores_mime_parameters():
    content, ext, mime = artifact_download_payload({"text": "# hi"}, mime_type="text/markdown; charset=utf-8")
    assert ext == ".md" and content == b"# hi"
    assert mime == "text/markdown; charset=utf-8"  # the returned media type is unchanged


def test_download_payload_text_prefers_markdown_extension():
    content, ext, mime = artifact_download_payload({"text": "# hi"}, mime_type="text/markdown")
    assert ext == ".md" and mime == "text/markdown" and content == b"# hi"


def test_download_payload_text_prefers_yaml_extension():
    content, ext, mime = artifact_download_payload({"text": "a: 1\n"}, mime_type="application/yaml")
    assert ext == ".yaml" and mime == "application/yaml" and content == b"a: 1\n"


def test_download_payload_text_prefers_moose_extension():
    content, ext, mime = artifact_download_payload({"text": "[Mesh]\n[]\n"}, mime_type="text/x-moose")
    assert ext == ".i" and mime == "text/x-moose" and content == b"[Mesh]\n[]\n"


@pytest.mark.parametrize(
    ("mime", "ext"),
    [
        ("text/x-python", ".py"),
        ("application/toml", ".toml"),
        ("application/xml; charset=utf-8", ".xml"),
        ("text/x-c++hdr", ".hpp"),
        ("text/x-fortran", ".f90"),
        ("application/x-sh", ".sh"),
        ("text/x-diff", ".diff"),
        ("text/plain", ".txt"),
    ],
)
def test_download_payload_text_extension_per_mime(mime, ext):
    _, got_ext, got_mime = artifact_download_payload({"text": "x"}, mime_type=mime)
    assert got_ext == ext and got_mime == mime


@pytest.mark.parametrize(
    ("mime", "ext"),
    [
        ("text/csv", ".csv"),
        ("application/csv", ".csv"),
        ("text/csv; charset=utf-8", ".csv"),
        ("text/tab-separated-values", ".tsv"),
    ],
)
def test_download_payload_table_extension_per_mime(mime, ext):
    content, got_ext, got_mime = artifact_download_payload({"text_body": "a,b\n1,2\n"}, mime_type=mime)
    assert got_ext == ext and got_mime == mime and content == b"a,b\n1,2\n"


def test_download_payload_serves_text_body_not_description():
    content, ext, _ = artifact_download_payload(
        {"text_body": "print(1)\n", "description": "A python sample"}, mime_type="text/x-python"
    )
    assert content == b"print(1)\n" and ext == ".py"


def test_download_payload_empty_text_body_is_an_empty_file():
    # An empty file is still content: it must not fall through to the description.
    payload = artifact_download_payload({"text_body": "", "description": "empty sample"}, mime_type="text/x-python")
    assert payload is not None
    content, ext, _ = payload
    assert content == b"" and ext == ".py"


def test_download_payload_none_when_nothing_inline():
    assert artifact_download_payload({"name": "x", "uri": "file:///tmp/x"}) is None


# --------------------------------------------------------------------------- #
# GET /api/artifacts/{id}/content
# --------------------------------------------------------------------------- #


async def _authed_client(monkeypatch, session_store, artifacts=None) -> TestClient:
    """TestClient with a valid cookie and a seeded session artifact catalog.

    ``session_store`` is the Valkey-backed store conftest already installed on
    ``app.state``, so seeding is a write rather than an assignment: ``SessionState``
    is a frozen snapshot.
    """
    from app import security
    from app.config import settings
    from app.main import app

    monkeypatch.setattr(settings, "jwt_secret", "test-secret", raising=False)
    monkeypatch.setattr(security.settings, "jwt_secret", "test-secret", raising=False)

    await session_store.reset("sid-artifact", "c1", artifacts=artifacts or [])

    token = security.issue_token(security.User(identifier="alice"), sid="sid-artifact")
    client = TestClient(app)
    client.cookies.set(settings.cookie_name, token)
    return client


def test_content_requires_auth():
    from app.main import app

    client = TestClient(app)
    resp = client.get("/api/artifacts/a1/content")
    assert resp.status_code == 401


async def test_content_404_when_not_in_catalog(monkeypatch, session_store):
    client = await _authed_client(monkeypatch, session_store, artifacts=[{"artifact_id": "other"}])
    resp = client.get("/api/artifacts/missing/content")
    assert resp.status_code == 404


async def test_content_streams_inline_json_body(monkeypatch, session_store):
    client = await _authed_client(
        monkeypatch,
        session_store,
        artifacts=[{"artifact_id": "a1", "name": "result", "json_body": {"answer": 42}}],
    )
    resp = client.get("/api/artifacts/a1/content")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("application/json")
    assert resp.json() == {"answer": 42}
    assert 'filename="result.json"' in resp.headers["content-disposition"]


async def test_content_streams_text_body_inline(monkeypatch, session_store):
    client = await _authed_client(
        monkeypatch,
        session_store,
        artifacts=[
            {
                "artifact_id": "a1",
                "name": "solver.py",
                "mime_type": "text/x-python",
                "text_body": "print('hi')\n",
                "description": "A python sample",
            }
        ],
    )
    resp = client.get("/api/artifacts/a1/content")
    assert resp.status_code == 200
    assert resp.content == b"print('hi')\n"
    assert resp.headers["content-disposition"].startswith("inline")
    assert 'filename="solver.py"' in resp.headers["content-disposition"]


async def test_content_empty_text_body_is_200_with_no_bytes(monkeypatch, session_store):
    client = await _authed_client(
        monkeypatch,
        session_store,
        artifacts=[
            {
                "artifact_id": "a1",
                "name": "empty.py",
                "mime_type": "text/x-python",
                "text_body": "",
                "description": "Empty sample",
            }
        ],
    )
    resp = client.get("/api/artifacts/a1/content")
    assert resp.status_code == 200
    assert resp.content == b""
    assert resp.headers["content-disposition"].startswith("inline")


async def test_content_streams_file_uri(monkeypatch, session_store, tmp_path):
    f = tmp_path / "doc.pdf"
    f.write_bytes(b"%PDF-1.4 fake")
    client = await _authed_client(
        monkeypatch,
        session_store,
        artifacts=[{"artifact_id": "a1", "name": "doc.pdf", "mime_type": "application/pdf", "uri": f"file://{f}"}],
    )
    resp = client.get("/api/artifacts/a1/content")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("application/pdf")
    assert resp.content == b"%PDF-1.4 fake"


async def test_content_502_when_resolve_fails(monkeypatch, session_store, caplog):
    import logging

    async def _fail(uri, *, cache_dir, artifact=None, artifact_id=None):
        return None

    monkeypatch.setattr(uri_resolver, "resolve_to_local_path", _fail)
    client = await _authed_client(
        monkeypatch,
        session_store,
        artifacts=[{"artifact_id": "a1", "name": "x", "uri": "https://store/a1?sig=SENTINEL-token"}],
    )
    with caplog.at_level(logging.WARNING, logger="app.routers.artifacts"):
        resp = client.get("/api/artifacts/a1/content")
    assert resp.status_code == 502
    assert resp.json()["detail"] == "Could not fetch the artifact's content."
    assert "SENTINEL" not in resp.text
    # The log names the artifact and the URI's scheme, never the URI itself.
    assert "SENTINEL" not in caplog.text
    assert "artifact a1: could not resolve its https URI" in caplog.text


async def test_content_404_when_in_catalog_but_no_content(monkeypatch, session_store):
    client = await _authed_client(monkeypatch, session_store, artifacts=[{"artifact_id": "a1", "name": "empty"}])
    resp = client.get("/api/artifacts/a1/content")
    assert resp.status_code == 404


# --------------------------------------------------------------------------- #
# A-4 — stable identity for id-less artifacts
# --------------------------------------------------------------------------- #


def test_artifact_identity_is_stable_distinct_and_prefers_explicit():
    a = {"name": "one.txt", "uri": "deeplynx://x/items/1"}
    b = {"name": "two.txt", "uri": "deeplynx://x/items/2"}
    ida, idb = artifact_identity(a), artifact_identity(b)
    assert ida and idb and ida != idb  # non-empty and distinct (no "" collision)
    assert ida == artifact_identity(dict(a))  # deterministic
    assert artifact_identity({"artifact_id": "explicit", "name": "x"}) == "explicit"


async def test_content_fetches_idless_inline_artifact(monkeypatch, session_store):
    art = {"name": "notes", "json_body": {"k": "v"}}  # no artifact_id/id
    client = await _authed_client(monkeypatch, session_store, artifacts=[art])
    resp = client.get(f"/api/artifacts/{artifact_identity(art)}/content")
    assert resp.status_code == 200
    assert resp.json() == {"k": "v"}


# --------------------------------------------------------------------------- #
# A-5 / A-6 — Content-Disposition type + filename escaping
# --------------------------------------------------------------------------- #


async def test_content_disposition_is_attachment_for_download(monkeypatch, session_store, tmp_path):
    f = tmp_path / "logs.zip"
    f.write_bytes(b"PK\x03\x04zip")
    client = await _authed_client(
        monkeypatch,
        session_store,
        artifacts=[{"artifact_id": "a1", "name": "logs.zip", "mime_type": "application/zip", "uri": f"file://{f}"}],
    )
    resp = client.get("/api/artifacts/a1/content")
    assert resp.status_code == 200
    assert resp.headers["content-disposition"].startswith("attachment;")


@pytest.mark.parametrize(
    ("name", "mime", "content_type", "disposition"),
    [
        ("bracket.step", "model/step", "model/step", "inline;"),
        # A CAD name under an unrelated specific MIME stays a download (SEC-1).
        ("evil.step", "text/xsl", "text/xsl", "attachment;"),
    ],
    ids=["step-mime-inline", "step-name-text-xsl-attachment"],
)
async def test_content_disposition_for_cad(monkeypatch, session_store, tmp_path, name, mime, content_type, disposition):
    """The CAD viewer fetches a STEP model inline under its declared type, never sniffed; a
    .step name typed as something else is not a CAD model and downloads."""
    f = tmp_path / name
    f.write_bytes(b"ISO-10303-21;\nHEADER;\nENDSEC;\n")
    client = await _authed_client(
        monkeypatch,
        session_store,
        artifacts=[{"artifact_id": "a1", "name": name, "mime_type": mime, "uri": f"file://{f}"}],
    )
    resp = client.get("/api/artifacts/a1/content")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith(content_type)
    assert resp.headers["content-disposition"].startswith(disposition)
    assert resp.headers["x-content-type-options"] == "nosniff"


async def test_content_disposition_escapes_dangerous_filename(monkeypatch, session_store):
    art = {"artifact_id": "a1", "name": 'ev"il\nname', "json_body": {"k": 1}}
    client = await _authed_client(monkeypatch, session_store, artifacts=[art])
    cd = client.get("/api/artifacts/a1/content").headers["content-disposition"]
    assert "\n" not in cd and "\r" not in cd  # no header injection
    # quote + newline stripped from the ascii name (.json appended for the inline body)
    assert 'filename="evilname.json"' in cd
    assert "filename*=UTF-8''" in cd  # RFC 5987 form carries the exact name


@pytest.mark.parametrize(
    ("metadata", "expected"),
    [
        ({"display": "panel"}, "panel"),
        ({"display": "PANEL "}, "panel"),
        ({"display": "inline"}, "inline"),
        ({"display": "sidebar"}, "inline"),  # unknown values fall back
        ({}, "inline"),
        (None, "inline"),
    ],
)
def test_artifact_display_comes_from_producer_metadata(metadata, expected) -> None:
    meta = to_artifact_meta(
        {"artifact_id": "a1", "name": "current.i", "mime_type": "text/plain", "metadata": metadata},
        conversation_id="c1",
    )
    assert meta is not None
    assert meta.display == expected
    assert meta.render_hint == "code"  # display never changes how it renders


# --------------------------------------------------------------------------- #
# GET /api/conversations/{cid}/artifacts/{aid}/content
# --------------------------------------------------------------------------- #


class _CatalogClient:
    """Stand-in for ConversationStateClient: an owner index plus artifact catalogs."""

    def __init__(
        self,
        *,
        owned: set[tuple[str, str]],
        catalogs: dict[str, dict[str, dict]],
        hidden: frozenset[str] = frozenset(),
    ):
        self.available = True
        self._owned = owned
        self._catalogs = catalogs
        self._hidden = hidden

    def owns(self, user_id: str, conv_id: str) -> bool:
        return (user_id, conv_id) in self._owned

    def get_meta(self, conv_id: str) -> dict:
        return {"hidden": "1"} if conv_id in self._hidden else {}

    def get_artifact(self, conv_id: str, artifact_id: str):
        return self._catalogs.get(conv_id, {}).get(artifact_id)


def _patch_catalog(monkeypatch, **kwargs) -> None:
    from app.routers import artifacts as artifacts_router

    fake = _CatalogClient(**kwargs)
    monkeypatch.setattr(artifacts_router, "ConversationStateClient", lambda _url: fake)


_PLOT = {"artifact_id": "a1", "name": "plot.json", "json_body": {"x": 1}, "mime_type": "application/json"}


async def test_conversation_content_serves_an_owned_conversation_the_session_left(monkeypatch, session_store):
    """Another tab rebinding the shared session must not break this tab's artifacts."""
    _patch_catalog(monkeypatch, owned={("alice", "c-old")}, catalogs={"c-old": {"a1": _PLOT}})
    client = await _authed_client(monkeypatch, session_store, artifacts=[])  # session bound to c1

    resp = client.get("/api/conversations/c-old/artifacts/a1/content")
    assert resp.status_code == 200
    assert resp.json() == {"x": 1}
    # The session-scoped route can't see it: that is the bug this route fixes.
    assert client.get("/api/artifacts/a1/content").status_code == 404


async def test_conversation_content_serves_the_bound_conversation_before_ownership(monkeypatch, session_store):
    _patch_catalog(monkeypatch, owned=set(), catalogs={"c1": {"a1": _PLOT}})
    client = await _authed_client(monkeypatch, session_store)

    assert client.get("/api/conversations/c1/artifacts/a1/content").status_code == 200


async def test_conversation_content_404s_for_another_users_conversation(monkeypatch, session_store):
    _patch_catalog(monkeypatch, owned={("bob", "c-bob")}, catalogs={"c-bob": {"a1": _PLOT}})
    client = await _authed_client(monkeypatch, session_store)

    resp = client.get("/api/conversations/c-bob/artifacts/a1/content")
    assert resp.status_code == 404
    assert resp.json()["detail"] == "Artifact not found"


async def test_conversation_content_404s_for_an_artifact_of_another_conversation(monkeypatch, session_store):
    _patch_catalog(monkeypatch, owned={("alice", "c2")}, catalogs={"c1": {"a1": _PLOT}, "c2": {}})
    client = await _authed_client(monkeypatch, session_store)

    assert client.get("/api/conversations/c2/artifacts/a1/content").status_code == 404


def test_conversation_content_requires_auth():
    from app.main import app

    assert TestClient(app).get("/api/conversations/c1/artifacts/a1/content").status_code == 401


def test_shaped_artifacts_name_their_conversation_content_route():
    from app.services.artifacts import shape_artifacts

    # Ids are quoted. A "/" would be quoted too, but Starlette decodes %2F before
    # routing, so such an id can't reach the route; real ids are uuid4/hex.
    [meta] = shape_artifacts([{"artifact_id": "a b", "name": "x"}], conversation_id="c 1")
    assert meta.content_url == "/api/conversations/c%201/artifacts/a%20b/content"


async def test_conversation_content_404s_when_valkey_is_down(monkeypatch, session_store, caplog):
    import logging

    from app.routers import artifacts as artifacts_router

    down = _CatalogClient(owned={("alice", "c1")}, catalogs={"c1": {"a1": _PLOT}})
    down.available = False
    monkeypatch.setattr(artifacts_router, "ConversationStateClient", lambda _url: down)
    client = await _authed_client(monkeypatch, session_store)

    with caplog.at_level(logging.WARNING, logger="app.routers.artifacts"):
        assert client.get("/api/conversations/c1/artifacts/a1/content").status_code == 404
    # The 404 can't say why, so the log does.
    assert "artifact a1 of c1: Valkey unavailable" in caplog.text


@pytest.mark.parametrize("owned", [{("alice", "c1")}, set()], ids=["owner", "bound-session"])
async def test_conversation_content_404s_for_a_deleted_conversation(monkeypatch, session_store, owned):
    """A soft-deleted conversation's artifacts go with it, for the owner and for a
    session still bound to it, as detail and resume already do."""
    _patch_catalog(monkeypatch, owned=owned, catalogs={"c1": {"a1": _PLOT}}, hidden=frozenset({"c1"}))
    client = await _authed_client(monkeypatch, session_store)  # session bound to c1

    resp = client.get("/api/conversations/c1/artifacts/a1/content")
    assert resp.status_code == 404
    assert resp.json()["detail"] == "Artifact not found"


@pytest.mark.parametrize(
    ("conversation_id", "artifact_id"),
    [("c1", "a1"), ("c1", "a b"), ("c 1", "a1")],
    ids=["plain", "space-in-artifact", "space-in-conversation"],
)
async def test_the_shaped_content_url_reaches_the_route(monkeypatch, session_store, conversation_id, artifact_id):
    """The URL shape_artifacts builds is one the router actually serves, so the hard-coded
    ``/api`` prefix and the quoting can't drift from the route."""
    from app.services.artifacts import shape_artifacts

    entry = {**_PLOT, "artifact_id": artifact_id}
    _patch_catalog(monkeypatch, owned={("alice", conversation_id)}, catalogs={conversation_id: {artifact_id: entry}})
    client = await _authed_client(monkeypatch, session_store)
    [meta] = shape_artifacts([entry], conversation_id=conversation_id)

    resp = client.get(meta.content_url)
    assert resp.status_code == 200
    assert resp.json() == {"x": 1}


async def test_conversation_content_streams_a_file_uri(monkeypatch, session_store, tmp_path):
    """The URI branch of the shared _serve, through the conversation route."""
    f = tmp_path / "doc.pdf"
    f.write_bytes(b"%PDF-1.4 fake")
    entry = {"artifact_id": "a1", "name": "doc.pdf", "mime_type": "application/pdf", "uri": f"file://{f}"}
    _patch_catalog(monkeypatch, owned={("alice", "c-old")}, catalogs={"c-old": {"a1": entry}})
    client = await _authed_client(monkeypatch, session_store)

    resp = client.get("/api/conversations/c-old/artifacts/a1/content")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("application/pdf")
    assert resp.content == b"%PDF-1.4 fake"
    # Every content response pins its declared type; only HTML gets the sandbox CSP.
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert "content-security-policy" not in resp.headers


_FRONTEND_SRCDOC = Path(__file__).resolve().parents[2] / "frontend/src/features/artifacts/viewers/htmlSrcDoc.ts"


def _frontend_frame_csp() -> str:
    """``HTML_FRAME_CSP`` as written in the frontend's htmlSrcDoc.ts."""
    match = re.search(r'export const HTML_FRAME_CSP =\s*"([^"]+)"', _FRONTEND_SRCDOC.read_text())
    assert match, f"HTML_FRAME_CSP not found in {_FRONTEND_SRCDOC}"
    return match.group(1)


def _assert_html_sandbox(headers) -> None:
    csp = headers["content-security-policy"]
    sandbox, _, rest = csp.partition(";")
    # Scripts stay off, the origin stays opaque, and a popup opened from the new tab stays
    # sandboxed: the sandbox grants popups only.
    assert set(sandbox.split()) == {"sandbox", "allow-popups"}
    assert "allow-scripts" not in csp and "allow-same-origin" not in csp
    # The new tab gets exactly the viewer frame's directives (one CSP, two copies).
    assert rest.strip() == _frontend_frame_csp()
    assert headers["x-content-type-options"] == "nosniff"


def _html_entry(name: str, mime: str | None, **content) -> dict:
    entry = {"artifact_id": "page", "name": name, **content}
    return entry if mime is None else {**entry, "mime_type": mime}


def _inline_entries(_tmp_path, name: str, mime: str | None) -> tuple[dict, dict]:
    html = _html_entry(name, mime, text_body="<p>hi</p>")
    md = {"artifact_id": "notes", "name": "notes", "mime_type": "text/markdown", "text_body": "# hi\n"}
    return html, md


def _file_entries(tmp_path, name: str, mime: str | None) -> tuple[dict, dict]:
    page, notes = tmp_path / "sample.html", tmp_path / "notes.md"
    page.write_text("<p>hi</p>")
    notes.write_text("# hi\n")
    html = _html_entry(name, mime, uri=f"file://{page}")
    md = {"artifact_id": "notes", "name": "notes.md", "mime_type": "text/markdown", "uri": f"file://{notes}"}
    return html, md


@pytest.mark.parametrize(
    ("make_entries", "name", "mime"),
    [
        (_inline_entries, "sample", "text/html"),
        (_file_entries, "sample.html", "text/html"),
        # The hint comes from the .html name alone (the debug agent's ``routing: extension``).
        (_inline_entries, "sample.html", None),
        (_inline_entries, "sample.html", "application/octet-stream"),
        (_file_entries, "sample.html", None),
        (_file_entries, "sample.html", "application/octet-stream"),
    ],
    ids=[
        "text-body",
        "file-uri",
        "text-body-by-extension",
        "text-body-octet-stream",
        "file-uri-by-extension",
        "file-uri-octet-stream",
    ],
)
async def test_html_content_served_sandboxed(monkeypatch, session_store, tmp_path, make_entries, name, mime):
    """Agent HTML is untrusted: both branches of _serve (inline Response, FileResponse) serve it
    inline as text/html under the sandbox CSP with nosniff, whether the HTML MIME or only the
    .html name marks it, so a new tab can't run its scripts on the app origin; a markdown
    artifact in the same branch gets neither header."""
    html, md = make_entries(tmp_path, name, mime)
    _patch_catalog(monkeypatch, owned={("alice", "c1")}, catalogs={"c1": {"page": html, "notes": md}})
    client = await _authed_client(monkeypatch, session_store)

    resp = client.get("/api/conversations/c1/artifacts/page/content")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/html")
    assert resp.headers["content-disposition"].startswith("inline")
    assert 'filename="sample.html"' in resp.headers["content-disposition"]
    _assert_html_sandbox(resp.headers)

    other = client.get("/api/conversations/c1/artifacts/notes/content")
    assert other.status_code == 200
    assert other.headers["content-type"].startswith("text/markdown")
    assert "content-security-policy" not in other.headers
    assert other.headers["x-content-type-options"] == "nosniff"


@pytest.mark.parametrize(
    ("extra", "content_type", "filename"),
    [
        ({"name": "sample", "mime_type": "application/xhtml+xml"}, "application/xhtml+xml", "sample.html"),
        ({"name": "sample.htm"}, "text/html", "sample.htm"),
        # A json_type decides the hint before the MIME; the HTML MIME still brings the CSP.
        (
            {"name": "sample", "mime_type": "text/html", "json_type": "prometheus.thermal_analysis.result.v1"},
            "text/html",
            "sample.html",
        ),
        # A tag never outranks a specific MIME: still html, still sandboxed.
        ({"name": "sample", "mime_type": "text/html", "tags": ["pdf"]}, "text/html", "sample.html"),
    ],
    ids=["xhtml-mime", "htm-extension", "html-mime-under-json-type", "html-mime-with-tag"],
)
async def test_html_variants_served_sandboxed(monkeypatch, session_store, extra, content_type, filename):
    """The other HTML forms the classifier knows (the XHTML MIME, a .htm name) and an HTML
    MIME whose hint comes from somewhere else (a json_type, a tag) all get the sandbox CSP and
    nosniff, inline."""
    entry = {"artifact_id": "page", "text_body": "<p>hi</p>", **extra}
    _patch_catalog(monkeypatch, owned={("alice", "c1")}, catalogs={"c1": {"page": entry}})
    client = await _authed_client(monkeypatch, session_store)

    resp = client.get("/api/conversations/c1/artifacts/page/content")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith(content_type)
    assert resp.headers["content-disposition"].startswith("inline")
    assert f'filename="{filename}"' in resp.headers["content-disposition"]
    _assert_html_sandbox(resp.headers)


async def test_html_hint_sandboxes_a_non_html_response(monkeypatch, session_store):
    """The .html name alone makes the hint html, so the sandbox applies even when the body
    served is not an HTML type (here the inline json_body, served as JSON)."""
    entry = {"artifact_id": "page", "name": "sample.html", "json_body": {"a": 1}}
    _patch_catalog(monkeypatch, owned={("alice", "c1")}, catalogs={"c1": {"page": entry}})
    client = await _authed_client(monkeypatch, session_store)

    resp = client.get("/api/conversations/c1/artifacts/page/content")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("application/json")
    _assert_html_sandbox(resp.headers)


async def test_conversation_content_404s_for_the_bound_session_when_valkey_is_down(monkeypatch, session_store):
    """The bound shortcut skips the ownership check, not the catalog read."""
    from app.routers import artifacts as artifacts_router

    down = _CatalogClient(owned=set(), catalogs={"c1": {"a1": _PLOT}})
    down.available = False
    monkeypatch.setattr(artifacts_router, "ConversationStateClient", lambda _url: down)
    client = await _authed_client(monkeypatch, session_store)  # session bound to c1

    assert client.get("/api/conversations/c1/artifacts/a1/content").status_code == 404
