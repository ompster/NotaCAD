# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Clients and other people outside the maker's organisation. They receive a CAD or BIM file and need to look at it, often without the software that made it. Do not assume they know CAD tools or this viewer.

## Product Purpose

A viewer for CAD and BIM files on Windows that opens in Edge or Chrome with no internet connection. People use it to:

- see what is in a file,
- check sizes (overall dimensions, point-to-point distances),
- look inside rooms and buildings (hide layers or elements, cut sections).

## Positioning

Files are opened on the user's own computer and cannot leave it: a Content Security Policy blocks network requests. The HTML needs no installation; neither form needs an account.

## Operating Context

The user opens the HTML file, then drops a model onto it or picks one. glTF and OBJ files with companion files are dropped together. Large Revit projects can take minutes to decode.

## Capabilities and Constraints

- Formats: STEP, IGES, STL, OBJ, glTF, GLB, DXF (ASCII), DWG, IFC, Revit RVT and RFA.
- Tools: orbit, pan, zoom, fit, standard views, grid with rulers, see through, measure, section plane, objects list with show and hide.
- Fully offline: no network requests at runtime, no telemetry, CDNs or external fonts, enforced by the Content Security Policy.
- Revit geometry is a partial reconstruction; the Revit families tested show no 3D geometry, only their stored picture. DWG and DXF 3D solids are approximate.
- Built as a single HTML file (`dist/NotaCAD.html`) and, since 2026-12-03, as a Windows app (Tauri; installer and portable exe in `dist/desktop/`). Unsigned by choice for now.
- Logo supplied by the maker: `assets/notacad-logo.png`.
- The DWG reader (LibreDWG) is GPL-3.0, so copies of the viewer are distributed under GPL-3.0. This matters because the viewer is meant for people outside the organisation.
- Third-party licence and NOTICE files stay with the product. The rvt-rs and LibreDWG builds are pinned (`rvt-pin.json`, `dwg-pin.json`, `ifc-pin.json`).
- Since 2026-12-04 it is published openly: code at https://github.com/ompster/NotaCAD, website from `docs/`, downloads as GitHub releases with the matching source.
- Decided 2026-12-03: the viewer is GPL-3.0 and is handed over as `dist/NotaCAD.zip` (`npm run package`), which holds the viewer, the licence and the matching source.

## Brand Commitments

- Working name: NotaCAD.
- Never copy Autodesk branding or interface.

## Evidence on Hand

Public sample files under `samples/`, fetched or listed by `test/fetch-samples.mjs`; a selection with licences that allow sharing is built into the viewer from `examples/` (credits in `examples/NOTICES.txt`). There are no testimonials, customers or performance claims; do not invent any. Not yet tested on very large drawings or in a visible browser on real graphics hardware.

## Product Principles

- Be honest about gaps: always say when geometry is partial, approximate or missing, and list what could not be displayed.
- Nothing leaves the computer.
- A first-time recipient should be able to open a file and look around without instructions.
- Never imply a measurement is more accurate than the decoded geometry.
