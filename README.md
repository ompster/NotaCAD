# NotaCAD

A single HTML file that opens CAD and BIM files in Edge or Chrome with no internet connection.

Download it from the [releases page](https://github.com/ompster/NotaCAD/releases/latest), or see the [website](https://ompster.github.io/NotaCAD/) (published by `.github/workflows/pages.yml` from `docs/`, with the viewer from the latest release at `app/`; its clips and pictures come from `node scripts/make-site-media.mjs`, which needs ffmpeg).

Build output: `dist/NotaCAD.html`. Double-click it, then drop a file on the page.

## Status
Proof of concept. STEP, IGES, STL, OBJ, glTF, GLB, DXF, DWG, IFC and Revit projects (.rvt) display. IFC is the reliable way to see a Revit model; opening a .rvt directly may be incomplete. The Revit families (.rfa) tested show file details and no 3D geometry. Tested 2026-12-03 in Chrome 158 and Edge 158 (headless) with public sample files, including DWGs saved as R13, R14, 2000, 2004, 2007, 2010, 2013 and 2018.

Controls: left drag orbits, right drag pans, wheel zooms, F fits. "Grid" (or G) shows or hides a floor grid with rulers, measured from the model's lowest corner. "Theme" (or T) switches between Studio and Blueprint. "Hide" on the info panel (or I) folds it away. "See through" makes surfaces translucent so you can look inside a room or housing.

- **Measure** (M): click two points. Corners snap. Shows the distance and the difference along each axis.
- **Section**: slices the model along X, Y or Z. Cut faces are left open.
- **Objects** (right panel): DWG and DXF by layer, STEP, IGES, OBJ and glTF by part, IFC and Revit by element type. Tick boxes show and hide; click something in the view to select it, H hides it.
- Revit files with no 3D geometry show the picture Revit saved inside them.

`node test/features.mjs` checks these in Chrome and Edge; `node test/run.mjs` checks the file formats.

## Samples
"Samples" in the viewer opens built-in files, so it can be tried without your own. They live in `examples/` and are collected by `node scripts/make-examples.mjs` from `samples/`; only add files whose licence allows sharing, and credit them there.

## Windows app
`npm run build:desktop` makes `dist/desktop/NotaCAD-setup.exe` (installer) and `NotaCAD-portable.exe` (runs without installing). It is the same page in a Tauri window (`desktop/`), using the Edge WebView2 engine that Windows 11 includes. The installer adds NotaCAD to "Open with" for DWG, DXF, RVT, RFA, STEP, IGES, STL and GLB without changing what opens them by default. Needs the Rust and Build Tools installs listed under "Revit support". The app is not code signed, so Windows shows "Windows protected your PC": choose More info, then Run anyway.

The logo is `assets/notacad-logo.png`; after changing it run `node scripts/make-logo.mjs`.

## Giving it to someone
Public copies are GitHub releases: run `npm run package`, then attach `NotaCAD-setup.exe` and `NotaCAD-portable.exe` (from `dist/desktop/`), `NotaCAD.html` and `NotaCAD-source.zip` (from `dist/`). To hand a copy to someone directly, give them `dist/NotaCAD.zip` as it is. It holds the viewer, the licence and the matching source code. The DWG reader is GPL-3.0 and the STEP/IGES reader is LGPL-2.1, so do not send the HTML on its own.

## Build
Needs Node.js and Git. In PowerShell:

    winget install --id OpenJS.NodeJS.LTS -e
    winget install --id Git.Git -e

Then, in a new terminal in this folder:

    npm ci --ignore-scripts
    npm run build

### Revit support
Without the steps below, `npm run build` makes a viewer with no Revit support.

Install once, each command on one line in PowerShell:

    winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--passive --wait --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
    winget install --id Rustlang.Rustup -e

Open a new terminal, then:

    rustup target add wasm32-unknown-unknown
    cargo install wasm-bindgen-cli --version 0.2.118 --locked

Then:

    npm run build:revit
    npm run build

`build:revit` checks out rvt-rs at the commit in `rvt-pin.json`, builds `rvt-wasm`, audits its WebAssembly imports for network access, and copies its LICENSE and NOTICE to `third_party/rvt-rs/`. Review notes: `RVT-RS-REVIEW.md`.

`dwg-pin.json` and `ifc-pin.json` pin the DWG and IFC readers; the build fails if an installed package differs.

### Getting an IFC file from Revit
The export is made in Revit, so ask whoever sent the `.rvt`.

1. Open the project, then File, Export, IFC.
2. Pick the "IFC2x3 Coordination View 2.0" setup. An IFC4 setup should also work.
3. To send only what one view shows, open a 3D view first, then Modify setup, Additional Content, "Export only elements visible in view".
4. Keep the file type as plain `.ifc`, then Export. NotaCAD does not open zipped or XML IFC, so extract a zipped file first.

Names can differ a little between Revit versions. These steps were not run here: no copy of Revit was used.

### Revit and IFC compared
On the RE1 apartment (Revit 2025 `.rvt` and Autodesk Revit's own IFC2X3 export of it, from Drshelden/IFC-ECS), both views have the same overall size, 4.6937 x 3.55 x 9.359 m. The IFC view draws every element the export gives a shape (72). The direct `.rvt` view is drawn from the reader's own IFC export, which cuts door openings out of walls (its glTF export does not; that is the fallback when any element would be lost). Compared element by element on overall extents and volume, 65 of the 72 agree within 5 mm and 3%. The 7 that differ are 2 chairs left as plain boxes, 4 walls that run 15 mm or 115 mm longer, and 1 wall with about 0.06 cubic metres more material. Some colours differ, such as a balcony that is glass in the IFC and solid in the `.rvt` view.

## Test

    npm run samples
    npm test

`samples` needs internet. `test` opens the built page from disk in the installed Chrome and Edge (headless, software WebGL), offline, loads each sample, and fails on any network request or policy violation. Screenshots and `report.json` go to `test/results/`. The conference room DWG case expects that file in the project root. Only the files in `examples/` are built into the viewer; the rest of `samples/` is for local testing.

## Network policy
The page has a Content Security Policy with `default-src 'none'`. Only the page's own script (by hash) and style run. `connect-src` and `img-src` allow only `blob:` and `data:`, which are in memory. `'unsafe-eval'` is allowed because some of the decoder libraries build their bindings with `new Function`; it does not permit any network access. A Content Security Policy does not control page navigation or WebRTC; the viewer uses neither.

## Limits
| Format | Not handled |
|---|---|
| STEP, IGES | Only surfaces and solids. No standalone curves, points or PMI. |
| STL | No units in the format. |
| OBJ | MTL colours only if dropped with the OBJ. No textures, no free-form curves or surfaces. |
| glTF, GLB | No animation playback. Only the default scene. |
| DWG, DXF | Model space only. 3D solids and surfaces are rebuilt from ACIS data by this viewer and are approximate. Not drawn: XLINE and RAY (infinite lines), WIPEOUT, TOLERANCE, OLE objects, polygon (M x N) meshes. Pattern hatches lose their dashes. Text uses a system font, not the drawing's font. Colours come from entity and layer colours, not materials. |
| DWG only | Lights and cameras are counted in the file details, not drawn. |
| DXF only | ASCII only. Solids in R2013 and later DXF are stored apart from the entity and are not read (the DWG shows them). ACAD_TABLE, MLINE, MULTILEADER and ARC_DIMENSION are listed, not drawn. |
| IFC | `.ifc` files, read with web-ifc. Tested 2026-12-04 in Chrome on IFC2X3 (up to a 70 MB Revit export, about 55 s and roughly 3 GB of browser memory), two IFC4 files and one IFC4X3 RC2 road model. A 47 MB ArchiCAD model had 69 elements missing (55 walls and 14 others; 65 of the 69 have openings cut into them and came out empty). Rooms, openings, annotations and the file's grid lines are not drawn. Elements with no drawable shape are listed. `.ifczip` and `.ifcxml` are not read. |
| RVT, RFA | Partial reconstruction. Rooms are not drawn. Both tested families gave no 3D geometry. Details in `RVT-RS-REVIEW.md`. Confidence scores come from rvt-rs and do not measure completeness. |

## Licences
Full texts are in the viewer under the "About" button.

- The DWG reader (libredwg-web, GNU LibreDWG) is **GPL-3.0**. With it built in, the HTML is distributed under the GPL-3.0: anyone you give it to must also be able to get this source project.
- The STEP/IGES engine (occt-import-js and Open CASCADE) is LGPL-2.1, used unmodified.
- rvt-rs, the Draco decoder and the Basis transcoder are Apache-2.0.

## Not built
Cut-face caps on sections, area and angle measuring, saving views.
