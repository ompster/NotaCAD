# NotaCAD: source code

Copyright (C) 2026 Nathan Ash.

Licensed under the GNU General Public License, version 3 (see LICENSE). It comes with no warranty.
Third-party parts keep their own licences; see third_party/ and "About" in the viewer.

## What is here
- The viewer: src/, build.mjs, scripts/, test/.
- vendor/upstream/: LibreDWG with its JavaScript and WebAssembly bindings (libredwg-web), occt-import-js,
  Open CASCADE Technology, and web-ifc with the C++ libraries it is built from (web-ifc-libs/), at the
  commits in source-pin.json. Sample drawings, test models, generated logs
  and manuals are left out.
- examples/: the sample files built into the viewer, with their credits in examples/NOTICES.txt.
- desktop/: the Windows app (Tauri), built with `npm run build:desktop`.
- vendor/rvt-rs/: the Revit reader (pin in rvt-pin.json). vendor/rvt-pkg/: its compiled output.
- linked/npm/ and linked/rust-crates/: the JavaScript packages and Rust crates compiled in.
- The Draco decoder and Basis Universal transcoder are the unmodified Apache-2.0 builds shipped inside
  three.js (linked/npm/three/examples/jsm/libs/). Their upstream source is at
  https://github.com/google/draco and https://github.com/BinomialLLC/basis_universal.

The DWG, STEP/IGES and IFC WebAssembly files in the viewer are the unmodified builds published in the npm
packages named in package.json. Their own build instructions are in vendor/upstream/.

## Build the viewer
Needs Node.js. In this folder:

    npm ci --ignore-scripts
    npm run build

`npm run package` also remakes the package to hand to others.
