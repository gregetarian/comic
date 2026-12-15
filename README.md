# Comicbrain

**Compose and Overlay Multiple Images on Clear Brains**

Three-dimensional brain figures, made in your browser.

## [Open Comicbrain](https://gregetarian.github.io/comic/)

Drop in a 3D NIfTI volume, an fsaverage or HCP fs_LR surface map, or a table containing one
value per cortical parcel. Comicbrain processes the data locally in your browser and
does not upload them to a server. Nothing needs to be installed for ordinary use.

> Comicbrain was released as Comic up to and including version 1.0.0. The `comic` command and `import comic`
> still work as aliases, so existing scripts and saved figure recipes run unchanged.

![Several statistical maps, each with its own colourmap, on one glass brain](figures/clusters_example.png)

## What it does

- Draws volumetric results as exposed voxel faces or smooth isosurfaces, or
  samples them onto pial, white, inflated or very inflated cortical surfaces.
- Loads native fsaverage GIFTI, MGH, MGZ and morphometry maps.
- Loads HCP fs_LR 32k maps (GIFTI `.func.gii` or CIFTI `.dscalar.nii`) and draws them on a
  bundled fs_LR surface without resampling, with NaN shown as grey "no data".
- Paints CSV or TSV parcel values onto the cortex with atlas boundaries, including bundled DK68 and Schaefer atlases.
- Combines several independently styled overlays, each with its own colourmap,
  threshold, colour limits, transparency and legend.
- Arranges, rotates, resizes, overlaps and cuts brain panels on a free canvas.
- Exports high-resolution PNG figures, separate colour bars, animated GIFs and a
  reusable `figure.json` display recipe.

Comicbrain is intended for already-computed human neuroimaging results. It is a figure
composer, not an analysis, registration or surface-statistics package.

## Make a figure

1. Open the [hosted viewer](https://gregetarian.github.io/comic/).
2. Drop in your data, or click **Demo**.
3. Choose the views, surfaces, colours and thresholds.
4. Export with **Save brain**, **Save bars** or **GIF**.

The first use downloads the application, template assets and scientific Python runtime.
Your input maps are processed on your computer.

## Reproduce it later

The viewer's **Copy CLI** button downloads `figure.json`, which records the layout,
cameras, cuts, surfaces, colours, thresholds and output size. Keep that file beside
the original input maps and a pinned Comicbrain release or commit.

For scripted or batch rendering, install the optional renderer from a checkout:

```bash
git clone https://github.com/gregetarian/comic
cd comic
python -m pip install -e ".[render]"
python -m playwright install chromium

comicbrain render zstat.nii.gz --spec figure.json -o figure.png
```

The command-line and Python interfaces use the same Three.js application in a
headless Chromium process. Playwright and its separate Chromium download are required.
A Python API is also available for notebooks and in-memory nibabel images.

See the [usage guide](docs/usage.md) for CLI and Python examples, supported inputs,
batch rendering, local serving and troubleshooting.

## Work with an AI assistant

Describe the figure you want in words. In the viewer, **Ask AI** copies a prompt holding
the figure's settings (never your data) into any chat assistant, such as ChatGPT, Claude or
Gemini; paste the reply back and click **Apply**. Coding assistants can instead edit
`figure.json`, render it with `comicbrain render` and look at the result.
[`llms.txt`](https://gregetarian.github.io/comic/llms.txt) describes the recipe format for
language models. See [Using Comicbrain with an AI assistant](docs/ai-assistants.md).

## Cortex and subcortex on one scale

A parcel table can also give values for the 14 FreeSurfer aseg subcortical structures,
named `L-Thalamus` or `Left-Thalamus` and so on. Comicbrain paints the cortical parcels and
colours each subcortical structure flat with the colour of its value on the same scale.
Such a table must list every parcel and every structure; pass `--allow-missing-regions`
to leave the missing ones unpainted. By default these maps use the diverging RdBu_r
colormap (blue below zero, white at zero, red above) with linear spacing and limits at ±m,
where m is the largest absolute value across all regions. Data without negative values
use the upper half of the colormap from 0 to m, so a value has the same colour in either
case. `--clim VMIN,VMAX` sets the limits explicitly. The 1,014-region example (Schaefer-1000 7-network atlas plus the 14
structures) is in [examples/hc001_1014](examples/hc001_1014):

```bash
comicbrain render --parcel-values examples/hc001_1014/flight_minus_rest_Hz.csv \
    --parcel-atlas schaefer1000_7 --spec examples/hc001_1014/cortex_subcortex.json \
    -o flight_minus_rest.png
```

The recipe shows lateral and medial views of each hemisphere with the subcortex, brainstem
and cerebellum where they sit in the head. Each view draws the other hemisphere's structures,
so in a medial view they stand in front of the medial wall; there the putamen hides the
pallidum, so turn a panel in the viewer to show it. In the viewer this is the
**Cortex + subcortex** layout. For a separate map of the cerebellum, a flatmap from
[SUITPy](https://github.com/DiedrichsenLab/SUITPy) shows it better than any 3D view. From Python,
`comicbrain.parcels.model_vector_to_table(values, names)` turns a model-order vector and its
region names (`7Networks_LH_Subcortex_thal`, ...) into the table; see
[render_flight_minus_rest.py](examples/hc001_1014/render_flight_minus_rest.py).

## Important limits

- The hosted volume workflow expects 3D maps aligned to MNI152. Comicbrain warns about
  obvious mismatches but does not register data.
- Bundled anatomy is a group template, not participant-specific anatomy.
- Surface projection, smoothing and cut slabs are display operations, not analyses.
- WebGL output can vary slightly between browsers and graphics backends.

Custom aligned templates and volume-only rendering are available through the
command-line and Python interfaces.

## Documentation

- [Using Comicbrain](docs/usage.md)
- [Publication figures and colour scales](docs/publication-figures.md)
- [Reusing `figure.json`](docs/reusing-figure-json.md)
- [Using Comicbrain with an AI assistant](docs/ai-assistants.md)
- [Methods and implementation](METHODS.md)
- [Contributing](CONTRIBUTING.md)
- [Preparing a release and archive](docs/release-preparation.md)

Comicbrain is original open-source software released under the [MIT License](LICENSE).
Bundled third-party software and data retain the terms recorded in
[NOTICE.md](NOTICE.md). Citation metadata are provided in
[CITATION.cff](CITATION.cff).

Comicbrain is free and always will be. If it saved you an afternoon of fiddling with
figures, you can [buy me a coffee](https://buymeacoffee.com/semilanceata).
