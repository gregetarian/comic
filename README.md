<h1 align="center">Comicbrain</h1>

<p align="center">
  <b>Compose and Overlay Multiple Images on a Clear Brain</b><br>
  Publication-ready 3D brain figures from NIfTI volumes, surface maps and parcel tables,<br>
  in the browser, from the command line or from Python.
</p>

<p align="center">
  <a href="https://gregetarian.github.io/comic/"><b>Open the app</b></a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="https://github.com/gregetarian/comic/blob/main/docs/usage.md">Usage guide</a> ·
  <a href="https://github.com/gregetarian/comic/blob/main/llms.txt">Guide for AI assistants</a>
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

Comicbrain turns finished neuroimaging results into 3D figures: statistical maps drawn inside a
glass brain or painted onto the cortex, several maps to a brain, each with its own colours. Every
figure is saved as a JSON recipe that the browser, the command line and Python all render the same
way.

## Features

- **3D glass brain.** Blobs are drawn in depth, from any angle, rather than flattened.
- **Many maps, one brain.** Each map keeps its own colour map, threshold and colour bar.
- **Common inputs.** MNI152 NIfTI volumes; fsaverage and HCP fs_LR 32k surface maps (GIFTI,
  CIFTI, MGH); and one value per parcel for the Desikan-Killiany and Schaefer atlases, with the
  subcortex, brainstem and cerebellum.
- **Free layout.** Arrange and cut panels on a canvas, then export a PNG, colour bars or a GIF.
- **Private.** The web app reads your files on your own computer and uploads nothing.

Comicbrain draws maps; FSL, SPM, AFNI, FreeSurfer or Nilearn compute them.

## Quick start

**In the browser:** open [the app](https://gregetarian.github.io/comic/), drop in your maps (or
click **Demo**) and export with **Save brain**. Nothing to install.

**Command line:**

```bash
pip install "comicbrain[render]"
python -m playwright install chromium
comicbrain render --example language --voxels smooth --threshold 3.1 --positive-only \
    --grid 1x3 --views left_lateral,dorsal,right_lateral --crop content -o language.png
```

Use your own file in place of `--example language`, for example `comicbrain render zstat1.nii.gz -o
zstat1.png`. A recipe saved in the browser with **Copy CLI** renders with
`comicbrain render zstat1.nii.gz --spec figure.json -o figure.png`.

**Python:**

```python
import comicbrain as cb

fig = cb.render("zstat1.nii.gz", threshold=3.1, voxels="smooth")
fig.save("zstat1.png")

# Surface maps, and one value per parcel (a CSV path, a dict or a pandas Series)
cb.render(surface_maps={"lh": "lh.thickness.mgh", "rh": "rh.thickness.mgh"}, cmap="viridis").save("thickness.png")
cb.render(parcel_values={"lh_superiorfrontal": 2.1, "rh_precuneus": -1.4}, parcel_atlas="dk68").save("parcels.png")
```

The [tutorial notebook](https://github.com/gregetarian/comic/blob/main/examples/tutorial.ipynb)
works through one map, several maps in one brain, recipes saved in the browser and a parcel
table. The [usage guide](https://github.com/gregetarian/comic/blob/main/docs/usage.md) covers
surfaces, parcel tables, batches and every option.

## Gallery

<p align="center">
  <img src="https://raw.githubusercontent.com/gregetarian/comic/main/figures/readme/parcels.png" width="80%"
       alt="A signed field of 100 values painted on the Schaefer 100-parcel atlas in red and blue, on the pial surface in lateral, medial and dorsal views, with parcel borders and a grey medial wall">
</p>
<p align="center"><i>One value per parcel on the Schaefer 100-parcel atlas.</i></p>

<p align="center">
  <img src="https://raw.githubusercontent.com/gregetarian/comic/main/figures/readme/thresholds.png" width="80%"
       alt="The language map at two thresholds in lateral, anterior and dorsal views: a strict copy opaque and outlined in black over a translucent copy at a lenient threshold">
</p>
<p align="center"><i>One map at two thresholds: an outlined strict copy over a translucent lenient one
(<a href="https://github.com/gregetarian/comic/blob/main/docs/publication-figures.md#transparency-and-thresholding">how</a>).</i></p>

## AI assistants

The app's **Ask AI** button lets any chat assistant edit a figure's settings, and
[`llms.txt`](https://github.com/gregetarian/comic/blob/main/llms.txt) tells coding assistants how to
drive the package. See [Using Comicbrain with an AI assistant](https://github.com/gregetarian/comic/blob/main/docs/ai-assistants.md).

## Documentation

- [Using Comicbrain](https://github.com/gregetarian/comic/blob/main/docs/usage.md): inputs, views, batches, limits and the local viewer
- [Python API reference](https://github.com/gregetarian/comic/blob/main/docs/api.md)
- [Publication figures and colour scales](https://github.com/gregetarian/comic/blob/main/docs/publication-figures.md)
- [Reusing `figure.json`](https://github.com/gregetarian/comic/blob/main/docs/reusing-figure-json.md)
- [Methods](https://github.com/gregetarian/comic/blob/main/METHODS.md), [Contributing](https://github.com/gregetarian/comic/blob/main/CONTRIBUTING.md) and the [Changelog](https://github.com/gregetarian/comic/blob/main/CHANGELOG.md)

## Licence and citation

MIT licence; bundled third-party data keep the terms in
[NOTICE.md](https://github.com/gregetarian/comic/blob/main/NOTICE.md). Please cite
[doi:10.5281/zenodo.25385349](https://doi.org/10.5281/zenodo.25385349) (GitHub's **Cite this
repository** button formats it). Versions up to 1.0.0 were called Comic, and `comic` still works.

Comicbrain is free. If it saved you an afternoon, you can
[buy me a coffee](https://buymeacoffee.com/semilanceata).
