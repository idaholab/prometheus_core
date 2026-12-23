# Third-party notices

The 3D libraries the frontend ships, with their licences and sources. The licence is the one each
installed package's `package.json` declares; the version is the one `package-lock.json` pins.

| Package | Licence | Source | How it ships |
|---|---|---|---|
| `three` | MIT | https://github.com/mrdoob/three.js | Bundled |
| `camera-controls` | MIT | https://github.com/yomotsu/camera-controls | Bundled (through `@thatopen/components`, and imported by the IFC viewer) |
| `@kitware/vtk.js` | BSD-3-Clause | https://github.com/Kitware/vtk-js | Bundled |
| `@thatopen/components` | MIT | https://github.com/ThatOpen/engine_components | Bundled |
| `@thatopen/fragments` | MIT | https://github.com/ThatOpen/engine_fragment | Bundled |
| `web-ifc` | MPL-2.0 | https://github.com/ThatOpen/engine_web-ifc | JavaScript bundled; its WebAssembly is loaded from unpkg (`https://unpkg.com/web-ifc@<version>/`) |
| `occt-import-js` | LGPL-2.1 | https://github.com/kovacsv/occt-import-js | Never bundled: served from `/vendor/occt/` |
| OpenCascade 7.6 (built into `occt-import-js`) | LGPL-2.1 with the Open CASCADE exception 1.0 | https://github.com/Open-Cascade-SAS/OCCT | Never bundled: served from `/vendor/occt/` |

## OpenCascade

`occt-import-js` is OpenCascade compiled to WebAssembly. Its files are served and shipped as they
are, under `/vendor/occt/`, separate from the app's own chunks: `occtVendor` in `vite.config.ts`
serves them in dev. In a build, it copies them from `node_modules/occt-import-js/dist/` into
`dist/vendor/occt/`. Nothing imports the package (`eslint.config.js` refuses an
import); the CAD viewer's Web Worker loads `/vendor/occt/occt-import-js-worker.js` by URL.

`dist/vendor/occt/` holds:

- `occt-import-js.js`, `occt-import-js.wasm` and `occt-import-js-worker.js`, unmodified;
- `license.occt-import-js.txt` and `license.occt.txt`, the licence texts the package ships;
- `SOURCE.md`, written in the build from the package's `package.json`: the version, the licence
  and the upstream release.

Because the files are unmodified and separate, they may be replaced by any build of the same API,
for example one built from the upstream source.
