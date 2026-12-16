# Viewer samples

This directory holds the sample files for the artifact viewers. These files use them today:

- The viewer playground cases in `platform/frontend/src/dev/viewer-playground/cases/`.
- `platform/frontend/src/dev/viewer-playground/sampleFetch.test.ts`.
- `platform/frontend/src/features/artifacts/playgroundCases.test.ts`.
- `platform/backend/tests/test_viewer_samples.py`.
- The Artifacts page's placeholders, through `samplesAt` in `platform/frontend/src/pages/artifactSamples.ts`
  (`report.pdf`, `part.vtk`, `part.stl`, `model.ifc`, `results.json` and the `mesh/` folder).
- The end-to-end viewer tests, `platform/frontend/e2e/full/viewers.spec.ts`. The e2e stack's stub
  agent (`platform/e2e/stub-client-agent`) hands out `part.stl`, `model.ifc`, `diagram.mmd` and
  `results.json` and `report.html` when a chat prompt names a mesh, an IFC model, a diagram, JSON or HTML. Its image copies them from this directory, so
  a renamed or removed sample also needs a change to the stub's `SAMPLES` and its `Dockerfile`.
- What the viewer tests check depends on what a sample holds: the IFC test looks for each kind of
  element `model.ifc` has, the diagram test for every node of `diagram.mmd`, and the JSON test for values and the line count
  of `results.json`. Change the test with
  the sample.

The production image does not contain the samples, because it copies only the built `dist/` folder.
The build stage of `platform/frontend/Dockerfile` does not copy the `e2e/` folder.

## The samples

| File | Viewer | Source | Content |
|---|---|---|---|
| `part.stl` | mesh | script | A small bracket: a base plate, an upright plate and a round boss, as a binary STL. |
| `mesh/surface_t0000.vtp` | mesh | script | The VTP surface that the backend mesh conversion makes from `part.stl`. |
| `mesh/manifest.json` | mesh | script | The manifest that the backend mesh conversion writes beside the VTP. |
| `mesh/meta.json` | mesh | script | The metadata that the backend mesh conversion writes beside the VTP. |
| `mesh/json_body.json` | mesh | script | The MeshViewer props that the backend sends in `json_body`. The `baseUrl` is `/api/artifacts/mesh/<dataset_id>`. |
| `model.ifc` | IFC | script | An IFC4 building: 4 walls, a floor slab, 2 columns, a beam, a door, a window, a roof slab, a pump and 2 pipe segments. The file names only the project, `Viewer sample project`. It has no person, organization or owner history. |
| `part.vtk` | mesh | script | The same bracket as `part.stl`, as a legacy ASCII VTK file. The placeholder `fuel_assy_mesh.vtk` downloads it. Its mesh viewer shows the bracket mesh sample in `mesh/`, not this file. |
| `report.pdf` | PDF | script | A one-page PDF with three lines of made-up text. |
| `diagram.mmd` | Mermaid | by hand | A flowchart of a sample analysis workflow. |
| `results.json` | JSON | by hand | A made-up analysis result. |
| `report.html` | HTML | by hand | A self-contained report page with a table, an in-page link and a script probe that must not run. |

The script is `platform/backend/scripts/export_viewer_samples.py`. It makes the mesh samples
with the backend's own conversion code (`app/services/mesh/service.py`), so they agree with what a
chat turn gets. It writes the IFC model with the Python standard library only. Its output does not
change from one run to the next.

## Regenerate the samples

Regenerate the samples after a change to the script or to the backend mesh conversion.

1. Go to `platform/backend`.
2. Run `uv run python scripts/export_viewer_samples.py`.
3. Commit the changed files in this directory.

The script does not write `diagram.mmd`, `results.json`, `report.html` or this file. Edit them by hand.

## The drift test

The backend test `platform/backend/tests/test_viewer_samples.py` runs the script into a temporary
directory. It compares that output with the committed files. The test fails when a committed sample
is different from the script output. It compares the VTP files by their points and cells, and the
other files byte for byte. When the test fails, regenerate the samples.

## Add a sample

1. Keep each file smaller than 200 KB.
2. Put a generated file in the script, not here by hand.
3. Add a row for the file to the table above.
