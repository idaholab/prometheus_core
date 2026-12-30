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
nothing is registered. It needs no platform credentials.
"""

import argparse
import copy
import json
import os
import runpy
import sys
import traceback
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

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
    """Run the entry point up to ``PrometheusAgent.run()`` and return that agent.

    The agent's app is built while the entry point is still ``__main__``, so a
    relative card path resolves next to it, as it does when the agent starts.

    Raises:
        DescribeError: If the entry point is missing, fails, starts a server
            itself, ends without calling ``PrometheusAgent.run()``, or calls it
            with a port other than ``AGENT_PORT``.
    """
    entry = entry.resolve()
    if not entry.is_file():
        raise DescribeError(f"entry point not found: {entry}")

    captured: List[PrometheusAgent] = []

    def capture(self: PrometheusAgent, host: str = "0.0.0.0", port: Optional[int] = None) -> None:
        # run() without a port listens on AGENT_PORT, which the platform sets when
        # it starts the agent. A port from anywhere else would ignore the platform.
        platform_port = int(os.getenv("AGENT_PORT", "8000"))
        if port is not None and port != platform_port:
            raise DescribeError(
                f"{entry.name} calls run(port={port}), but the platform chooses the port "
                "and sets AGENT_PORT when it starts the agent. Call run() without a "
                "port, or pass it the value of AGENT_PORT."
            )
        if not captured:
            # Build the app as run() does, so the card is the one it would serve:
            # configure_app() and the custom endpoints complete it. The app has no
            # authentication (a build has no AGENT_SECRET) and is never served.
            self._assemble_app(
                register_on_startup=False, max_content_length=None, authenticate=False
            )
        captured.append(self)

    def refuse(*args: Any, **kwargs: Any) -> None:
        raise DescribeError(
            f"{entry.name} started a server without calling PrometheusAgent.run(). "
            "describe needs the entry point to build the agent and call its run()."
        )

    original_run = PrometheusAgent.run
    original_uvicorn_run = uvicorn.run
    original_argv = sys.argv
    original_path = list(sys.path)
    PrometheusAgent.run = capture  # type: ignore[method-assign, assignment]
    uvicorn.run = refuse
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


def _write_json(path: Path, payload: Dict[str, Any]) -> None:
    # Sorted keys: the same code always gives the same bytes.
    path.write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def write_description(agent: PrometheusAgent, out: Path) -> List[Path]:
    """Write ``card.json`` and ``manifest.json`` for a loaded agent into ``out``.

    Raises:
        DescribeError: If the agent's manifest declaration is not valid.
    """
    card = describe_card(agent)
    try:
        manifest = agent.build_manifest().to_json_dict()
    except ValueError as exc:  # pydantic's ValidationError is a ValueError
        raise DescribeError(f"the agent's manifest is not valid: {exc}") from exc

    out.mkdir(parents=True, exist_ok=True)
    card_path = out / CARD_FILE
    manifest_path = out / MANIFEST_FILE
    _write_json(card_path, card)
    _write_json(manifest_path, manifest)
    return [card_path, manifest_path]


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
    try:
        agent = load_agent(Path(args.entry))
        written = write_description(agent, Path(args.out))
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
