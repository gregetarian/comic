<h1 align="center">Comicbrain</h1>

<p align="center">
  <b>Compose and Overlay Multiple Images on Clear Brains</b><br>
  Publication-ready 3D brain figures from NIfTI volumes, surface maps and parcel tables,<br>
  in the browser, from the command line or from Python.
</p>

<p align="center">
  <a href="https://gregetarian.github.io/comic/"><b>Open the app</b></a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/usage.md">Usage guide</a> ·
  <a href="llms.txt">Guide for AI assistants</a>
</p>

<p align="center">
  <a href="https://github.com/gregetarian/comic/actions/workflows/ci.yml"><img alt="Tests" src="https://github.com/gregetarian/comic/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/gregetarian/comic/blob/main/LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-blue.svg"></a>
  <a href="https://pypi.org/project/comicbrain/"><img alt="PyPI" src="https://img.shields.io/pypi/v/comicbrain.svg"></a>
  <a href="https://doi.org/10.5281/zenodo.25385349"><img alt="DOI" src="https://zenodo.org/badge/DOI/10.5281/zenodo.25385349.svg"></a>
  <a href="https://github.com/gregetarian/comic/blob/main/pyproject.toml"><img alt="Python 3.9 or later" src="https://img.shields.io/badge/python-3.9%2B-blue.svg"></a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/gregetarian/comic/main/figures/readme/composition.png" width="100%"
       alt="Four meta-analytic maps (faces, addiction, default network and language), each in its own colour, drawn as smooth translucent blobs inside a glass brain with inked fold lines, in left and right lateral and medial views around a dorsal view">
</p>

Comicbrain draws already-computed neuroimaging results as 3D figures: statistical maps as
smooth or voxel-faced blobs inside a glass brain with inked fold lines, or painted onto the
cortical surface. Several maps can share one brain, each with its own colour map, threshold and
colour bar. Every figure is stored as a JSON recipe, so you, a script or an AI assistant can
render it again later.

## Why Comicbrain

- **Depth, not a flat projection.** A 2D glass brain collapses the map along each axis.
  Comicbrain draws the blobs in 3D inside the brain, from any angle, and colours each blob by its
  peak along the line of sight, as a glass-brain projection does.
- **Many maps on one brain.** Each map keeps its own colour map, threshold, cluster extent, colour
  limits, opacity, outline and colour bar.
- **Every common input.** NIfTI volumes in MNI152 space; fsaverage surface maps (GIFTI, MGH, MGZ);
  HCP fs_LR 32k maps (`.func.gii` or CIFTI `.dscalar.nii`) drawn on an fs_LR mesh without
  resampling; and tables of one value per parcel for the Desikan-Killiany atlas and the Schaefer
  atlases (100 to 1,000 parcels, 7 or 17 networks), optionally with the 14 aseg subcortical
  structures, the cerebellar cortex, the brainstem and the ventral diencephalon.
- **Cortex and subcortex together.** The subcortical structures, brainstem and cerebellum sit where
  they are in the head, beside a pial, inflated or very inflated cortex.
- **Free composition.** Arrange, rotate, resize, overlap and cut panels on a free canvas, then
  export a high-resolution PNG, separate colour bars, a turntable GIF and the `figure.json` recipe.
- **Scriptable and reproducible.** The browser, the command line and Python share one renderer, so
  a recipe saved in the browser renders the same figure headlessly. A 1600 x 1000 figure at double
  resolution takes 10 to 15 seconds on an ordinary CPU; no GPU is needed.
- **Private.** The web app reads your files on your own computer and uploads nothing.
- **Ready for AI assistants.** Recipes are plain JSON that a language model can read and edit.
  The app's **Ask AI** button passes edits through any chat assistant, and [`llms.txt`](https://github.com/gregetarian/comic/blob/main/llms.txt)
  tells coding assistants how to drive the package.

Comicbrain is a figure composer. Analysis packages such as FSL, SPM, AFNI, FreeSurfer and Nilearn
compute the maps; Comicbrain draws them.

## Quick start

### In the browser

Open **[gregetarian.github.io/comic](https://gregetarian.github.io/comic/)**, drop in your maps (or
click **Demo**), choose views, colours and thresholds, then export with **Save brain**, **Save
bars** or **GIF**. **Copy CLI** downloads `figure.json` with the command that renders it again.
Nothing needs to be installed.

### From the command line

```bash
pip install "comicbrain[render]"
python -m playwright install chromium     # the headless browser that draws the figures
```

A first figure from a bundled example map (a Neurosynth z map), with no data of your own:

```bash
comicbrain render --example language --voxels smooth --threshold 3.1 --positive-only \
    --grid 1x3 --views left_lateral,dorsal,right_lateral --crop content -o language.png
```

Then with your own files:

```bash
# A statistical map in the default eight views (lateral, medial, anterior, dorsal, subcortex)
comicbrain render zstat1.nii.gz --threshold 3.1 -o zstat1.png

# Two maps on one brain, each with its own colour map
comicbrain render faces.nii.gz places.nii.gz --cmap Purples,YlGnBu --threshold 3.1 \
    --voxels smooth --grid 1x3 --views left_lateral,dorsal,right_lateral -o two_maps.png

# A volume sampled onto the inflated cortex
comicbrain render zstat1.nii.gz --voxels surface --surface inflated --threshold 3.1 -o surface.png

# One value per parcel: list the atlas's region names, then render a CSV of region,value rows
comicbrain parcels names dk68
comicbrain render --parcel-values values.csv --parcel-atlas dk68 --cmap RdBu_r -o parcels.png

# An HCP fs_LR 32k CIFTI map, drawn without resampling
comicbrain render --surface-map cifti=effect.dscalar.nii -o effect.png

# A figure composed in the browser and saved with Copy CLI
comicbrain render zstat1.nii.gz --spec figure.json -o figure.png
```

Each render also writes the colour bars to `<name>_colorbars.png`. `comicbrain render --help` lists
every option, and `python -m comicbrain` runs the same command when the script is not on your
`PATH`.

### From Python

```python
import comicbrain as cb

fig = cb.render(cb.example_map("language"), threshold=3.1, positiveOnly=True, voxels="smooth",
                grid="1x3", views=["left_lateral", "dorsal", "right_lateral"], crop="content")
fig.save("language.png")      # also writes language_colorbars.png
```

In Jupyter, `fig` displays inline. `cb.render` takes a path, a nibabel image, an `(array, affine)`
pair, or a list of these for several maps; give per-map options as lists, such as
`cmap=["YlGnBu", "Purples"]`. `cb.render_spec("figure.json", ["zstat1.nii.gz"])` renders a browser
recipe with new data, and `with cb.RenderSession() as session:` keeps one browser open for a batch
of figures. The [usage guide](https://github.com/gregetarian/comic/blob/main/docs/usage.md) covers the rest.

## Gallery

<p align="center">
  <img src="https://raw.githubusercontent.com/gregetarian/comic/main/figures/readme/parcels.png" width="80%"
       alt="A signed field of 100 values painted on the Schaefer 100-parcel atlas in red and blue, on the pial surface in lateral, medial and dorsal views, with parcel borders and a grey medial wall">
</p>

One value per parcel on the Schaefer 100-parcel, 17-network atlas, with parcel borders, fold lines
and a grey medial wall.

<p align="center">
  <img src="https://raw.githubusercontent.com/gregetarian/comic/main/figures/readme/thresholds.png" width="80%"
       alt="The language map at two thresholds in lateral, anterior and dorsal views: a strict copy opaque and outlined in black over a translucent copy at a lenient threshold">
</p>

One map at two thresholds: the strict copy is opaque and outlined, and a 40% opaque copy at the
lenient threshold shows what lies below it.
[Taylor and colleagues (2026)](https://doi.org/10.1038/s41592-026-03206-7) recommend showing such
subthreshold context; [Publication figures](https://github.com/gregetarian/comic/blob/main/docs/publication-figures.md#transparency-and-thresholding)
gives the command.

Both figures, and the one at the top, come from
[`examples/paper/make_figures.py`](https://github.com/gregetarian/comic/blob/main/examples/paper/make_figures.py), which prints the command
behind every image.

## Work with an AI assistant

- **Chat assistants.** In the app, **Ask AI** copies a prompt holding the figure's settings (never
  your data) for ChatGPT, Claude, Gemini or any other chat assistant. Paste the reply back and
  click **Apply**.
- **Coding assistants.** Point the assistant at [`llms.txt`](https://github.com/gregetarian/comic/blob/main/llms.txt). It covers installation,
  the commands for common requests and the render, look, edit loop on `figure.json`.
- **Working on this repository.** [`AGENTS.md`](https://github.com/gregetarian/comic/blob/main/AGENTS.md) gives the conventions and test commands.

See [Using Comicbrain with an AI assistant](https://github.com/gregetarian/comic/blob/main/docs/ai-assistants.md) for both round trips.

## Cortex and subcortex on one scale

A parcel table can also give values for the 14 FreeSurfer aseg subcortical structures, named
`L-Thalamus` or `Left-Thalamus` and so on. Comicbrain paints the cortical parcels and colours each
subcortical structure flat with the colour of its value on the same scale. Such a table must list
every parcel and every structure; `--allow-missing-regions` leaves the missing ones unpainted.
Rows for the cerebellar cortex (`Left-Cerebellum-Cortex` or `L-Cerebellum`), the brainstem
(`Brain-Stem` or `Brainstem`) and the ventral diencephalon (`Left-VentralDC` or `L-VentralDC`) are
optional, and the ventral diencephalon is drawn only when a table gives it a value.
These maps use the diverging RdBu_r colour map by default (blue below zero, white at zero, red
above), with linear spacing and limits at ±m, where m is the largest absolute value across all
regions. Data without negative values use the upper half of the colour map from 0 to m, so a value
has the same colour either way, and `--clim VMIN,VMAX` sets the limits explicitly. The 1,014-region
example (the Schaefer 1,000-parcel 7-network atlas plus the 14 structures) is in
[examples/hc001_1014](https://github.com/gregetarian/comic/blob/main/examples/hc001_1014):

```bash
comicbrain render --parcel-values examples/hc001_1014/flight_minus_rest_Hz.csv \
    --parcel-atlas schaefer1000_7 --spec examples/hc001_1014/cortex_subcortex.json \
    -o flight_minus_rest.png
```

The recipe shows lateral and medial views of each hemisphere with the subcortex, brainstem and
cerebellum where they sit in the head. In the viewer this is the **Cortex + subcortex** layout.
Each of these views (`cortex_subcort_l` and its siblings) pairs one cortical hemisphere with the
subcortex and cerebellum of the **opposite** side, since the same-side structures would hide the
medial surface; note this in the figure legend. For a detailed map of the cerebellum, a flatmap
from [SUITPy](https://github.com/DiedrichsenLab/SUITPy) shows it better than any 3D view. From Python,
`comicbrain.parcels.model_vector_to_table(values, names)` turns a model-order vector and its region
names into the table; see
[render_flight_minus_rest.py](https://github.com/gregetarian/comic/blob/main/examples/hc001_1014/render_flight_minus_rest.py).

## Limits

- The volume workflow expects 3D maps aligned to MNI152. Comicbrain warns about obvious mismatches
  but does not register data; custom aligned templates and volume-only rendering are available
  from the command line and Python.
- The bundled anatomy is a group template, not a participant's own anatomy.
- Surface projection, smoothing and cut slabs are display operations, not analyses.
- WebGL output can differ slightly between browsers and graphics backends.

## Documentation

- [Using Comicbrain](https://github.com/gregetarian/comic/blob/main/docs/usage.md): command line, inputs, batches, troubleshooting
- [Python API reference](https://github.com/gregetarian/comic/blob/main/docs/api.md)
- [Publication figures and colour scales](https://github.com/gregetarian/comic/blob/main/docs/publication-figures.md)
- [Reusing `figure.json`](https://github.com/gregetarian/comic/blob/main/docs/reusing-figure-json.md)
- [Using Comicbrain with an AI assistant](https://github.com/gregetarian/comic/blob/main/docs/ai-assistants.md) and [`llms.txt`](https://github.com/gregetarian/comic/blob/main/llms.txt)
- [Methods and implementation](https://github.com/gregetarian/comic/blob/main/METHODS.md)
- [Contributing](https://github.com/gregetarian/comic/blob/main/CONTRIBUTING.md) and [`AGENTS.md`](https://github.com/gregetarian/comic/blob/main/AGENTS.md)
- [Preparing a release and archive](https://github.com/gregetarian/comic/blob/main/docs/release-preparation.md)
- [Changelog](https://github.com/gregetarian/comic/blob/main/CHANGELOG.md)

## Licence, citation and support

Comicbrain is original open-source software under the [MIT License](https://github.com/gregetarian/comic/blob/main/LICENSE). Bundled third-party
software and data keep the terms recorded in [NOTICE.md](https://github.com/gregetarian/comic/blob/main/NOTICE.md). If Comicbrain helps your
work, please cite the archived release ([doi:10.5281/zenodo.25385349](https://doi.org/10.5281/zenodo.25385349),
which always points to the latest version) with the metadata in [CITATION.cff](https://github.com/gregetarian/comic/blob/main/CITATION.cff) (GitHub's **Cite this
repository** button formats it).

Comicbrain was released as Comic up to and including version 1.0.0. The `comic` command and
`import comic` still work, so existing scripts and saved recipes run unchanged.

Comicbrain is free and always will be. If it saved you an afternoon of fiddling with figures, you
can [buy me a coffee](https://buymeacoffee.com/semilanceata).
