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

"""Write an agent's card and manifest, without starting the agent.

The platform reads an agent's description from the last layer of its image, so
an agent's Dockerfile ends with::

    RUN python -m prometheus_api.agent.describe --out /prometheus/agent

That writes ``card.json`` (the agent card, without an address) and
``manifest.json`` (what the agent asks of the platform) from the agent's own
code, so they can't drift from it.

The command runs the agent's entry point (``agent.py`` by default) the way
``python agent.py`` does, with ``PrometheusAgent.run()`` replaced: the agent and
its app are built by the code that builds them at startup, so the card is the one
the agent would serve, but the app gets no authentication, no server starts and
nothing is registered. It needs no platform credentials. An entry point that
serves the agent itself, with ``uvicorn.run(agent.build_app())``, is stopped at
``uvicorn.run()`` in the same way.
"""

import argparse
import copy
import json
import os
import runpy
import sys
import tempfile
import traceback
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import uvicorn

from .base import PrometheusAgent

#: Where the platform looks in an agent image.
DEFAULT_OUT = "/prometheus/agent"
CARD_FILE = "card.json"
MANIFEST_FILE = "manifest.json"


class DescribeError(RuntimeError):
    """The agent could not be described. The message says what to change.

    ``agent_traceback`` is the traceback of the agent's own failure, when its
    code raised while it was loaded.
    """

    def __init__(self, message: str, agent_traceback: Optional[str] = None):
        super().__init__(message)
        self.agent_traceback = agent_traceback


def _agent_traceback(exc: BaseException) -> str:
    """Format ``exc`` from the agent's first frame on, without describe's own frames."""
    tb = exc.__traceback__
    # runpy is a frozen module on current Pythons, where its frames have no real path.
    own = (__file__, runpy.__file__, "<frozen runpy>")
    while tb is not None and tb.tb_frame.f_code.co_filename in own:
        tb = tb.tb_next
    return "".join(traceback.format_exception(type(exc), exc, tb))


def load_agent(entry: Path) -> PrometheusAgent:
    """Run the entry point up to where it would serve the agent, and return that agent.

    That is ``PrometheusAgent.run()``, or ``uvicorn.run()`` given the app the
    agent's ``build_app()`` returned. The agent's app is built while the entry
    point is still ``__main__``, so a relative card path resolves next to it, as
    it does when the agent starts.

    Raises:
        DescribeError: If the entry point is missing, fails, starts a server
            with an app that isn't an agent's, ends without serving an agent,
            or serves it on a port other than ``AGENT_PORT``.
    """
    entry = entry.resolve()
    if not entry.is_file():
        raise DescribeError(f"entry point not found: {entry}")

    captured: List[PrometheusAgent] = []
    # The apps the entry point built itself, each with its agent.
    built: List[Tuple[Any, PrometheusAgent]] = []

    def check_port(port: int, call: str) -> None:
        # The platform sets AGENT_PORT when it starts the agent, and run() without
        # a port listens there. A port from anywhere else would ignore the platform.
        if port != int(os.getenv("AGENT_PORT", "8000")):
            raise DescribeError(
                f"{entry.name} calls {call}, but the platform chooses the port and "
                "sets AGENT_PORT when it starts the agent. Call run() without a port, "
                "or pass the value of AGENT_PORT as the port."
            )

    def capture(self: PrometheusAgent, host: str = "0.0.0.0", port: Optional[int] = None) -> None:
        if port is not None:
            check_port(port, f"run(port={port})")
        if not captured:
            # Build the app as run() does, so the card is the one it would serve:
            # configure_app() and the custom endpoints complete it. The app has no
            # authentication (a build has no AGENT_SECRET) and is never served.
            self._assemble_app(
                register_on_startup=False, max_content_length=None, authenticate=False
            )
        captured.append(self)

    original_run = PrometheusAgent.run
    original_build_app = PrometheusAgent.build_app
    original_configure_auth = PrometheusAgent._configure_auth
    original_uvicorn_run = uvicorn.run

    def build_app(self: PrometheusAgent, *args: Any, **kwargs: Any) -> Any:
        app = original_build_app(self, *args, **kwargs)
        built.append((app, self))
        return app

    def skip_auth(self: PrometheusAgent, app: Any) -> None:
        # A build has no AGENT_SECRET, and the app is never served.
        return None

    def serve(app: Any = None, *args: Any, **kwargs: Any) -> None:
        # An entry point that serves the agent itself: uvicorn.run(agent.build_app()).
        agent = next((agent for built_app, agent in built if built_app is app), None)
        if agent is None:
            raise DescribeError(
                f"{entry.name} started a server with an app that describe can't tie to "
                "an agent. Call the agent's run(), or pass uvicorn.run() the app that "
                "the agent's build_app() returned."
            )
        # uvicorn listens on 8000 when it is given no port.
        port = kwargs.get("port", 8000)
        check_port(port, f"uvicorn.run(port={port})")
        captured.append(agent)

    original_argv = sys.argv
    original_path = list(sys.path)
    PrometheusAgent.run = capture  # type: ignore[method-assign, assignment]
    PrometheusAgent.build_app = build_app  # type: ignore[method-assign, assignment]
    PrometheusAgent._configure_auth = skip_auth  # type: ignore[method-assign]
    uvicorn.run = serve
    sys.argv = [str(entry)]
    # `python agent.py` puts the script's directory first on the path.
    sys.path.insert(0, str(entry.parent))
    try:
        runpy.run_path(str(entry), run_name="__main__")
    except DescribeError:
        raise
    except SystemExit as exc:
        if not captured:
            raise DescribeError(
                f"{entry.name} exited (code {exc.code!r}) before PrometheusAgent.run()"
            ) from exc
    except Exception as exc:
        raise DescribeError(
            f"{entry.name} failed while loading: {exc!r}", _agent_traceback(exc)
        ) from exc
    finally:
        PrometheusAgent.run = original_run  # type: ignore[method-assign]
        PrometheusAgent.build_app = original_build_app  # type: ignore[method-assign]
        PrometheusAgent._configure_auth = original_configure_auth  # type: ignore[method-assign]
        uvicorn.run = original_uvicorn_run
        sys.argv = original_argv
        sys.path[:] = original_path

    if not captured:
        raise DescribeError(
            f"{entry.name} ended without calling PrometheusAgent.run(). describe "
            "runs it as `python agent.py` does, so build the agent and call run() "
            'under `if __name__ == "__main__":`.'
        )
    return captured[0]


def _files_under(directory: Path, skip: Path) -> Dict[str, Tuple[int, int]]:
    """Return the size and modification time of every file under ``directory``.

    ``skip`` and what is under it are left out.
    """
    files: Dict[str, Tuple[int, int]] = {}
    for parent, directories, names in os.walk(directory):
        directories[:] = [name for name in directories if Path(parent, name) != skip]
        for name in names:
            path = Path(parent, name)
            status = path.lstat()
            files[str(path.relative_to(directory))] = (status.st_size, status.st_mtime_ns)
    return files


def _refuse_files_written_while_loading(
    entry: Path, before: Dict[str, Tuple[int, int]], after: Dict[str, Tuple[int, int]]
) -> None:
    """Fail when loading the agent created, changed or removed a file beside it.

    Whatever the entry point writes lands in the image layer that should hold
    only the description. This looks only under the entry point's directory, so
    it is not the whole check: that is listing the layer of the built image.
    """
    touched = sorted(
        name for name in before.keys() | after.keys() if before.get(name) != after.get(name)
    )
    if not touched:
        return
    shown = ", ".join(touched[:5])
    if len(touched) > 5:
        shown += f" (and {len(touched) - 5} more)"
    raise DescribeError(
        f"{entry.name} created, changed or removed files in {entry.parent} while "
        f"loading: {shown}. The image layer this step makes may hold only {CARD_FILE} "
        f"and {MANIFEST_FILE}. The code that runs when {entry.name} is imported, when "
        "the agent is constructed and in configure_app() runs in the image build, so "
        "it must not write files."
    )


def describe_card(agent: PrometheusAgent) -> Dict[str, Any]:
    """Return the card the agent serves, without the address it would serve it at.

    The platform assigns each instance its address, and the one known at build
    time is the build container's.
    """
    card = copy.deepcopy(agent.get_raw_agent_card())
    card.pop("url", None)
    for interface in card.get("supportedInterfaces") or []:
        if (
            isinstance(interface, dict)
            and str(interface.get("protocolBinding", "")).upper() == "JSONRPC"
        ):
            interface.pop("url", None)
    return card


def _to_json(payload: Dict[str, Any]) -> str:
    # Sorted keys: the same code always gives the same bytes.
    return json.dumps(payload, indent=2, sort_keys=True) + "\n"


def _write_files(out: Path, contents: Dict[str, str]) -> List[Path]:
    """Write every file into ``out``, or none of them.

    Each file is written beside its destination and then moved onto it, so a
    failure leaves no part of the set behind, and a symlink at a destination is
    replaced, not written through.
    """
    temporary: List[Path] = []
    placed: List[Path] = []
    try:
        for name, text in contents.items():
            handle, temporary_name = tempfile.mkstemp(dir=out, prefix=f".{name}.")
            temporary.append(Path(temporary_name))
            with os.fdopen(handle, "w", encoding="utf-8") as file:
                file.write(text)
            # mkstemp makes the file private; whoever reads the image may not be its owner.
            os.chmod(temporary_name, 0o644)
        for name, path in zip(contents, temporary):
            os.replace(path, out / name)
            placed.append(out / name)
    except BaseException:
        for path in temporary + placed:
            path.unlink(missing_ok=True)
        raise
    return placed


def write_description(agent: PrometheusAgent, out: Path) -> List[Path]:
    """Write ``card.json`` and ``manifest.json`` for a loaded agent into ``out``.

    Both files are written, or neither is.

    Raises:
        DescribeError: If the agent's manifest declaration is not valid, or a
            file can't be written.
    """
    card = describe_card(agent)
    try:
        manifest = agent.build_manifest().to_json_dict()
    except ValueError as exc:  # pydantic's ValidationError is a ValueError
        raise DescribeError(f"the agent's manifest is not valid: {exc}") from exc
    contents = {CARD_FILE: _to_json(card), MANIFEST_FILE: _to_json(manifest)}

    try:
        out.mkdir(parents=True, exist_ok=True)
        return _write_files(out, contents)
    except OSError as exc:
        raise DescribeError(
            f"cannot write {CARD_FILE} and {MANIFEST_FILE} to {out}: {exc}. To try the "
            "command outside an image build, pass --out with a directory you can write to."
        ) from exc


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m prometheus_api.agent.describe",
        description="Write an agent's card.json and manifest.json without starting it.",
    )
    parser.add_argument(
        "--out",
        default=DEFAULT_OUT,
        help=f"directory to write into (default: {DEFAULT_OUT})",
    )
    parser.add_argument(
        "--entry",
        default="agent.py",
        help="the script the image runs to start the agent (default: agent.py)",
    )
    args = parser.parse_args(argv)

    # Nothing but the two files may land in the image layer this step makes.
    sys.dont_write_bytecode = True
    entry = Path(args.entry).resolve()
    out = Path(args.out).resolve()
    try:
        before = _files_under(entry.parent, skip=out)
        agent = load_agent(entry)
        _refuse_files_written_while_loading(entry, before, _files_under(entry.parent, skip=out))
        written = write_description(agent, out)
    except DescribeError as exc:
        # The summary goes last, where the end of a build log shows it.
        if exc.agent_traceback:
            print(exc.agent_traceback, file=sys.stderr, end="")
        print(f"describe: {exc}", file=sys.stderr)
        return 1
    for path in written:
        print(f"describe: wrote {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
