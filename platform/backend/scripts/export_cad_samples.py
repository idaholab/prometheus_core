#!/usr/bin/env python3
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

"""Write the CAD viewer samples to ``../frontend/e2e/samples/cad/``.

``assembly.step`` is a made-up assembly with names and colours: a base plate and a bracket
sub-assembly (an upright and two bolt-and-washer sets). ``part.igs`` and ``part.brep`` hold one
block each. OpenCascade writes them, and its output is not byte-stable from one version to the
next, so the samples were made once and are committed; no test regenerates them. Every header date
is fixed and no login name is written. Run the script from ``platform/backend``::

    uv run --with cadquery-ocp python scripts/export_cad_samples.py
"""

from __future__ import annotations

import re
from pathlib import Path

from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder
from OCP.BRepTools import BRepTools
from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt, gp_Trsf, gp_Vec
from OCP.IFSelect import IFSelect_RetDone
from OCP.IGESControl import IGESControl_Writer
from OCP.Interface import Interface_Static
from OCP.Quantity import Quantity_Color, Quantity_TOC_RGB
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_AsIs
from OCP.TCollection import TCollection_ExtendedString, TCollection_HAsciiString
from OCP.TDataStd import TDataStd_Name
from OCP.TDocStd import TDocStd_Document
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS_Shape
from OCP.XCAFDoc import XCAFDoc_ColorGen, XCAFDoc_DocumentTool

BACKEND = Path(__file__).resolve().parent.parent
CAD_DIR = BACKEND.parent / "frontend" / "e2e" / "samples" / "cad"

# The STEP header that replaces the one the writer stamps with the time, the host system and the
# OpenCascade version: a fixed date, and no author or organization
_STEP_FILE_NAME = "FILE_NAME('assembly.step','2026-01-01T00:00:00',(''),(''),'','Viewer sample','');"
# The IGES date format, YYYYMMDD.HHMMSS
_IGES_DATE = "20260101.000000"


def _at(x: float, y: float, z: float) -> TopLoc_Location:
    """A location that moves a component by (x, y, z)."""
    transform = gp_Trsf()
    transform.SetTranslation(gp_Vec(x, y, z))
    return TopLoc_Location(transform)


def _cylinder(radius: float, height: float) -> TopoDS_Shape:
    """A cylinder standing on the origin along +z."""
    return BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(0, 0, 0), gp_Dir(0, 0, 1)), radius, height).Shape()


def write_step(path: Path) -> None:
    """Write the sample assembly, with names, colours and a nested sub-assembly, as STEP AP214."""
    doc = TDocStd_Document(TCollection_ExtendedString("XmlXCAF"))
    shapes = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    colors = XCAFDoc_DocumentTool.ColorTool_s(doc.Main())

    def name(label, text: str) -> None:
        TDataStd_Name.Set_s(label, TCollection_ExtendedString(text))

    def part(shape: TopoDS_Shape, text: str, rgb: tuple[float, float, float]):
        label = shapes.AddShape(shape, False)
        name(label, text)
        colors.SetColor(label, Quantity_Color(*rgb, Quantity_TOC_RGB), XCAFDoc_ColorGen)
        return label

    def place(parent, child, location: TopLoc_Location, text: str) -> None:
        name(shapes.AddComponent(parent, child, location), text)

    plate = part(BRepPrimAPI_MakeBox(120.0, 80.0, 8.0).Shape(), "base-plate", (0.55, 0.57, 0.60))
    upright = part(BRepPrimAPI_MakeBox(8.0, 80.0, 60.0).Shape(), "upright", (0.16, 0.42, 0.78))
    bolt = part(_cylinder(4.0, 14.0), "bolt", (0.80, 0.20, 0.15))
    washer = part(_cylinder(7.0, 1.5), "washer", (0.85, 0.75, 0.25))

    # A nested sub-assembly: one bolt with its washer
    fastener = shapes.NewShape()
    name(fastener, "fastener-set")
    place(fastener, bolt, _at(0, 0, 0), "bolt")
    place(fastener, washer, _at(0, 0, 0), "washer")
    bracket = shapes.NewShape()
    name(bracket, "bracket")
    place(bracket, upright, _at(0, 0, 8), "upright")
    place(bracket, fastener, _at(30, 20, 8), "fastener-set")
    place(bracket, fastener, _at(30, 60, 8), "fastener-set")
    root = shapes.NewShape()
    name(root, "sample-assembly")
    place(root, plate, _at(0, 0, 0), "base-plate")
    place(root, bracket, _at(0, 0, 0), "bracket")
    shapes.UpdateAssemblies()

    Interface_Static.SetCVal_s("write.step.schema", "AP214IS")
    Interface_Static.SetCVal_s("write.step.product.name", "sample-assembly")
    writer = STEPCAFControl_Writer()
    writer.SetNameMode(True)
    writer.SetColorMode(True)
    if not writer.Transfer(doc, STEPControl_AsIs):
        raise RuntimeError("the STEP writer could not transfer the assembly")
    if writer.Write(str(path)) != IFSelect_RetDone:
        raise RuntimeError(f"the STEP writer could not write {path}")
    text = re.sub(r"FILE_NAME\(.*?\);", _STEP_FILE_NAME, path.read_text(), flags=re.S)
    path.write_text(text)


def write_iges(path: Path, solid: TopoDS_Shape) -> None:
    """Write one solid as IGES, with a fixed date and the author ``sample``."""
    writer = IGESControl_Writer("MM", 1)
    writer.AddShape(solid)
    writer.ComputeModel()
    # The writer stamps the time and the login name of whoever runs it: replace both
    model = writer.Model()
    section = model.GlobalSection()
    date = TCollection_HAsciiString(_IGES_DATE)
    section.SetAuthorName(TCollection_HAsciiString("sample"))
    section.SetDate(date)
    section.SetLastChangeDate(date)
    model.SetGlobalSection(section)
    if not writer.Write(str(path)):
        raise RuntimeError(f"the IGES writer could not write {path}")


def write_brep(path: Path, solid: TopoDS_Shape) -> None:
    """Write one solid in the OpenCascade BREP format."""
    if not BRepTools.Write_s(solid, str(path)):
        raise RuntimeError(f"the BREP writer could not write {path}")


def write_samples(out_dir: Path) -> list[Path]:
    """Write the CAD samples to ``out_dir`` and return their paths."""
    out_dir.mkdir(parents=True, exist_ok=True)
    step_path = out_dir / "assembly.step"
    write_step(step_path)
    block = BRepPrimAPI_MakeBox(40.0, 30.0, 20.0).Shape()
    iges_path = out_dir / "part.igs"
    write_iges(iges_path, block)
    brep_path = out_dir / "part.brep"
    write_brep(brep_path, block)
    return [step_path, iges_path, brep_path]


def main() -> None:
    for path in write_samples(CAD_DIR):
        print(f"wrote {path.relative_to(BACKEND.parent)} ({path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
