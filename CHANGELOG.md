# Changelog

Versions follow [semantic versioning](https://semver.org): the third number rises for fixes,
the second for new features, and the first for changes that break existing commands or recipes.

## 1.4.0 (2026-12-22)

### Added

- `cb.render` takes surface maps (`surface_maps`) and parcel tables (`parcel_values`, as a path, a
  dictionary or a pandas Series, with `parcel_atlas`), so Python no longer needs to run the command
  line for them. The same inputs and options give the same PNG from Python and from the command
  line, and a parcel table brings the same defaults. `allow_missing=True` corresponds to
  `--allow-missing-regions`.
- `cb.render` accepts a CIFTI `.dscalar.nii` in place of a volume, as the command line does.

### Changed

- The error for a region name that a parcel table should not hold now lists the aseg structures
  that are accepted, in the viewer, on the command line and in Python. The usage guide and
  `llms.txt` list them too.

## 1.3.0 (2026-12-21)

### Added

- An outline round the regions of a map on the cortical surface whose values are at or beyond
  a threshold: `style.highlight` in a recipe, `--highlight` and `--highlight-threshold` on the
  command line, and the Highlight controls in the viewer. The line has its own width, colour
  and opacity, neighbouring regions share one outline, and the outline follows the threshold.
- A glow outside that outline (`--glow`, `--glow-color`, `--glow-alpha`). It starts at the line
  and fades over a chosen distance in millimetres along the surface.
- The subcortical structures of a parcel table are outlined in the same way, with no glow.
- A choice of fold-line style: `style.outline.stroke`, `--line-style` and **line style** in the
  viewer, each `tapered` or `uniform`.

### Changed

- Fold lines on the cortex are tapered by default. A deep fold is drawn at the full line width,
  a shallow fold thinner, and a line narrows to a point where its fold flattens out. Lowering
  the edge threshold inks shallower folds and thickens the lines already drawn. Lines on the
  very inflated surface keep one width.
- The default look is a nearly clear cortex whose anatomy is carried by its lines: cortex alpha
  0.09 (was 1.17), line width 3.5 (was 1) and edge threshold 0.018 (was 0.02), with the outer
  contour at the line width.
- A recipe saved with an earlier version names no fold-line style, so it now draws tapered
  lines. Add `--line-style uniform`, or `"stroke": "uniform"` under `style.outline`, to render
  it as before. The paper's recipes in `examples/paper/recipes` carry that setting.

### Fixed

- A map painted on the cortex with no base colour no longer shows through from the far side of
  the hemisphere. Fold walls on the lateral side appeared as slivers of colour in medial views.

## 1.2.2 (2026-12-19)

### Fixed

- `cb.render`, `cb.render_spec`, `cb.Scene` and `cb.RenderSession` now work inside Jupyter and
  other programs that run an asyncio event loop. Earlier versions stopped there with an error
  from Playwright. The pixels of a render are unchanged.

### Added

- A tutorial notebook, `examples/tutorial.ipynb`: one map, the three ways to draw a volume,
  several maps in one brain, recipes saved in the browser, one map at two thresholds and a
  parcel table.

## 1.2.1 (2026-12-18)

### Changed

- A shorter README. The details on cortex and subcortex parcel tables moved to the usage guide.
- The 1,014-region parcel example (`examples/parcels_1014`) uses simulated values.

## 1.2.0 (2026-12-18)

### Added

- `comicbrain --version`.
- A cortex shape menu in the viewer (folded, inflated or very inflated). The sulci menu shows
  only for the very inflated shape.
- Clear messages for a colour map name that does not exist (with close matches), for more
  views than the grid holds, for an unknown atlas, and for `comicbrain bake` without both
  `--out` and `--surfaces`.
- Help text for every command-line flag.

### Changed

- `cb.render` picks the same colour maps as the command line when none is given: YlGnBu for
  one map, and YlGnBu, Reds, Greens and so on for several. `cmap="auto"` still chooses one
  from the data.
- `comicbrain open` serves the viewer on 127.0.0.1 only.
- The viewer's downloads are named `comicbrain*.png` and its Python snippets use
  `import comicbrain as cb`. The Outline button is now called Folds.
- `comicbrain parcels list` shows only the atlases that are present.

### Fixed

- With maps loaded, ticking advanced settings no longer squeezes the row of global controls
  out of reach.
- Renders run in parallel no longer share one temporary file for uploaded maps.
- Spin GIFs play at the frame rate asked for.
- The package no longer ships the viewer's test files.

## 1.1.0 (2026-12-18)

The first release on PyPI, and the first under the name Comicbrain. The `comic` command and
`import comic` still work.

### Added

- HCP fs_LR 32k surface maps (GIFTI pairs and CIFTI dense scalars), drawn on a bundled fs_LR
  mesh without resampling.
- A very inflated cortical surface, with lines along the landmark sulci.
- Parcel tables: the bundled Desikan-Killiany (DK68) atlas, Schaefer 1000 parcels with the 14
  subcortical structures on one scale, and optional cerebellar cortex, brainstem and ventral
  diencephalon rows.
- Categorical display of label atlases with discrete colours.
- **Ask AI** in the viewer, `llms.txt` and `AGENTS.md`, for editing figures with a chat or
  coding assistant.
- `comicbrain render --example`, `comicbrain parcels names` and `python -m comicbrain`.
- One map at two thresholds: an outlined strict copy inside a translucent lenient copy.
- A Python API reference (`docs/api.md`).

### Changed

- The default look: a whiter glass cortex (cortex alpha 1.17), 1 px fold lines at an edge
  threshold of 0.02 and a 1.7 px outer contour, in the viewer, the command line and Python.
  Version 1.0.0's look returns with `--cortex-alpha 0.09 --line-w 3.5 --edge-thr 0.018`.
- Blobs take the colour of their peak along the line of sight, as a glass-brain projection does.
- Fold lines have the same width in every panel and direction, start only at clear depth
  steps and stay visible over blobs that lie behind the cortex.
- Parcel colours switch exactly on their border lines.
- The subcortex and cerebellum are drawn with clean, solid outlines.
- Renders are several times faster.
- A figure saved in the browser replays with the same framing, inputs, styles and legends
  from the command line and Python.

### Fixed

- Blocky and smooth meshes sit on the NIfTI voxel centres.
- Fold lines no longer show through the medial wall or cross a no-data patch.
- A translucent overlay keeps its extent behind the glass cortex.

## 1.0.0 (2026-08-31)

The first tagged release, under the name Comic.
