# Using Comicbrain

For most users, the hosted browser application is the simplest route. The command-line
and Python interfaces are optional tools for reproducible, automated or batch output.

## Browser workflow

Open [Comicbrain](https://gregetarian.github.io/comic/) and drop one of the following onto
the page:

- a 3D NIfTI volume;
- left and/or right fsaverage GIFTI, MGH, MGZ or morphometry files;
- left and/or right HCP fs_LR 32k GIFTI files (`.func.gii`), or one CIFTI `.dscalar.nii`; or
- a CSV, TSV or text table containing one value per atlas parcel.

The processing pipeline runs locally through Pyodide. The application is a static site:
its code and template assets are downloaded, but the data you load are not sent to a
server. The first use also downloads the scientific Python runtime.

Each loaded map gets its own controls for representation, colourmap, threshold, cluster
extent, colour limits, transparency and edges. Several overlays can be shown together.
The upper overlay row takes priority where opaque geometry overlaps.

Volume blobs are coloured by their peak along the line of sight (**colour: peak**, the
default), so a blob's core shows its strongest value, as in a glass-brain projection.
**colour: surface** colours each point by the value at the blob's edge, which is paler.
The CLI equivalent is `--color-by peak` or `--color-by surface`.

The Free Canvas layout allows panels to be moved, resized, overlapped, rotated and cut.
Cuts can be planar, spherical or cubic. **Cut MRI** displays the bundled 1-mm template
anatomy on a plane, while **Cut map** samples values from the original statistical grid.

Export the brain image with **Save brain**, its separate legends with **Save bars**, or a
turntable with **GIF**. **Copy CLI** downloads a reusable `figure.json` and copies matching
terminal and Python commands.

The viewer, commands and Python calls share one default look: a nearly clear glass cortex
whose anatomy is carried by the lines, with **cortex α** 0.09, **line w** 3.5 and **edge thr**
0.018. On the command line these are `--cortex-alpha`, `--line-w` and `--edge-thr`; in a style
they are `glass.maxOpacity`, `outline.width` and `outline.threshold`. The outer contour takes the
fold lines' width unless `--silhouette-w` (`outline.silhouette.width`) sets its own. A
`figure.json` saved with **Copy CLI** stores every setting, so it renders as the viewer showed it.

Fold lines are tapered by default (**line style**, `--line-style`, `outline.stroke`). Each line
is graded by its fold: a deep fold, where a gyrus hides the sulcus behind it, gets the full line
width, a shallow fold gets a thinner line, and a line thins to a point where its fold runs out.
The edge threshold sets how shallow a fold may be, so lowering it adds folds and thickens the
lines already drawn. `--line-style uniform` draws every fold as a round stroke of the full width.
Lines on the very inflated surface are always uniform.

## Supported data and atlases

Volumetric inputs must be three-dimensional. Reduce a 4D time series to a statistic,
effect-size or label map before loading it. The hosted template assumes MNI152 alignment.

Native surface inputs must correspond to the bundled fsaverage surface. Lower-resolution
standard icosahedral fsaverage maps are expanded to the bundled surface; arbitrary vertex
counts are rejected rather than silently misregistered.

### HCP fs_LR 32k maps

A map with 32,492 vertices per hemisphere is treated as HCP fs_LR 32k and drawn on a bundled
fs_LR surface, vertex for vertex. It is never resampled to fsaverage. Two forms are accepted:

- one GIFTI per hemisphere, for example `stat.L.func.gii` and `stat.R.func.gii` (`lh`/`rh`
  and BIDS `hemi-L`/`hemi-R` names pair up in the same way); or
- one CIFTI dense scalar file, `stat.dscalar.nii`, which holds both hemispheres. Its first
  map is used, and any subcortical voxels in the file are ignored.

A vertex whose value is NaN, and any vertex a CIFTI file does not model (normally the medial
wall), is drawn in a flat grey "no data" colour at every threshold. Set the colour with
`--no-data-color` or `style.voxel.noDataColor`. Zero is an ordinary value, not "no data".

```bash
comicbrain render stat.dscalar.nii -o figure.png
comicbrain render --surface-map 'lh=stat.L.func.gii,rh=stat.R.func.gii' -o figure.png
comicbrain render --surface-map 'cifti=stat.dscalar.nii,name=Effect' --surface veryinflated -o figure.png
```

While an fs_LR map is loaded, the cortical shell of the whole figure is the fs_LR mesh. It
offers three surfaces: the group-average midthickness (selected by `pial`, since fs_LR has no
group pial surface), `inflated` and `veryinflated`. Both inflated
surfaces are made by smoothing the midthickness in place, so they stay in MNI152 space.

A very inflated surface (fs_LR or fsaverage) has its sulci opened out, so its cortical lines
run along the floors of the sulci. By default it draws the outline and two landmarks, the
central sulcus and the lateral fissure; `--sulci all` (`style.outline.sulci: "all"`) draws
every sulcus. With atlas borders shown, a fold that still hides a border (at the
intraparietal sulcus, for example) is drawn as a border line, so the parcels' colours meet
along a line there too.

Limits of the fs_LR mesh:

- fs_LR and fsaverage surface maps, including parcel tables, cannot share one figure.
- Atlas boundaries and the medial-wall mask are defined on fsaverage and are unavailable.
- Volumes can still be shown as voxels or isosurfaces beside an fs_LR map, but projecting a
  volume onto the cortex uses the fsaverage surface and will not sit on the fs_LR shell.
- Other densities (164k, 59k) and CIFTI types (`.dtseries.nii`, `.dlabel.nii`) are not read.

Parcel tables may use region names or atlas row order. **Desikan–Killiany DK68** is
bundled, together with Schaefer 100, 200, 400 and 1000 atlases in both 7- and 17-network
versions. A bare 68-value vector is interpreted in the ENIGMA/FreeSurfer DK order: 34 left
hemisphere regions followed by the same 34 right-hemisphere regions. Named DK tables may use
bare bilateral names such as `bankssts`, or hemisphere-qualified forms such as
`lh_bankssts`, `rh_bankssts`, `bankssts-lh` and `bankssts-rh`.

A row count alone cannot distinguish the 7- and 17-network Schaefer variants, so Comicbrain asks
when names do not resolve the ambiguity. Unmatched region names are errors. To see the names an
atlas accepts, print them one per line:

```bash
comicbrain parcels names dk68            # lh_bankssts ... rh_insula
comicbrain parcels names schaefer400_7   # 7Networks_LH_Vis_1 ...
comicbrain parcels list                  # every atlas, and whether it is installed
```

### Cortex and subcortex on one scale

A parcel table can also give values for FreeSurfer aseg structures. Comicbrain paints the cortical
parcels and colours each structure flat with the colour of its value on the same scale. These are
the accepted names:

| Structure | Left | Right | Also accepted (left shown) |
|---|---|---|---|
| Thalamus | `Left-Thalamus` | `Right-Thalamus` | `L-Thalamus`, `Left-Thalamus-Proper` |
| Caudate | `Left-Caudate` | `Right-Caudate` | `L-Caudate` |
| Putamen | `Left-Putamen` | `Right-Putamen` | `L-Putamen` |
| Pallidum | `Left-Pallidum` | `Right-Pallidum` | `L-Pallidum` |
| Hippocampus | `Left-Hippocampus` | `Right-Hippocampus` | `L-Hippocampus` |
| Amygdala | `Left-Amygdala` | `Right-Amygdala` | `L-Amygdala` |
| Accumbens | `Left-Accumbens-area` | `Right-Accumbens-area` | `L-Accumbens`, `Left-Accumbens` |
| Cerebellar cortex (optional) | `Left-Cerebellum-Cortex` | `Right-Cerebellum-Cortex` | `L-Cerebellum`, `Left-Cerebellum` |
| Ventral diencephalon (optional) | `Left-VentralDC` | `Right-VentralDC` | `L-VentralDC` |
| Brainstem (optional) | `Brain-Stem` | (one midline structure) | `Brainstem` |

A table that names any of the first seven structures must list all 14 of them (left and right) and
every parcel; `--allow-missing-regions` leaves the missing ones unpainted. The optional rows can be
given or left out one by one. A cerebellar cortex value colours the whole cerebellum of that side,
whose mesh also encloses the white matter, and the ventral diencephalon is drawn only when a table
names it. Any other aseg row, such as a ventricle or white matter, is an error, so remove those
rows first.

These maps use the diverging RdBu_r colour map by default (blue below zero, white at zero, red
above), with limits at ±m, where m is the largest absolute value across all regions. Data without
negative values use the upper half of the colour map, from 0 to m, so a value has the same colour
either way; `--clim VMIN,VMAX` sets the limits explicitly.

[examples/parcels_1014](https://github.com/gregetarian/comic/blob/main/examples/parcels_1014)
holds simulated values for the Schaefer 1,000-parcel 7-network atlas plus the 14 structures:

```bash
comicbrain render --parcel-values examples/parcels_1014/simulated_values.csv \
    --parcel-atlas schaefer1000_7 --spec examples/parcels_1014/cortex_subcortex.json \
    -o simulated.png
```

Its recipe uses the `cortex_subcort_*` views (the **Cortex + subcortex** layout in the viewer),
which show the subcortex and cerebellum of the opposite side (see [Views](#views)). From Python,
`comicbrain.parcels.model_vector_to_table(values, names)` turns a vector and its region names into
the table; see
[render_example.py](https://github.com/gregetarian/comic/blob/main/examples/parcels_1014/render_example.py).

FreeSurfer's own atlases (`aparc`, Destrieux `a2009s`, `aparc_sub`, `yeo7`, `yeo17`) and
HCP-MMP1 (`hcpmmp1`) cannot be shipped, so `comicbrain parcels bake a2009s` builds one from an
fsaverage subject on your machine. It looks in `$COMICBRAIN_FSAVERAGE`, then
`$SUBJECTS_DIR/fsaverage` and `$FREESURFER_HOME/subjects/fsaverage`, and downloads MNE's copy
of fsaverage only when none of them holds the atlas.

### Outline the regions above a threshold

`--highlight` draws a line round the part of a map on the cortical surface whose values pass the
threshold. Neighbouring regions above the threshold share one outline, so the line follows the
outer boundary of each group and leaves out the borders inside it. `--glow` adds a glow that
starts at the line and fades outwards over the surface.

```bash
comicbrain render --parcel-values values.csv --parcel-atlas schaefer400_7 \
    --highlight-threshold 0.5 --highlight-color '#000000' --highlight-w 6 \
    --glow 8 --glow-color '#ffd23f' -o highlighted.png
```

- `--highlight-threshold` outlines only values at or beyond it, so the strongest regions of a map
  shown in full can be picked out. Without it the outline follows the display threshold
  (`--threshold`). Values count by magnitude; with `--positive-only`, positive values only.
- The outline works for parcel tables, surface maps and volumes drawn with `--voxels surface`.
  Subcortical structures in a parcel table are outlined when their value passes the threshold;
  the glow is drawn on the cortical surface only.
- `--highlight-w` is the line's thickness in output pixels, like the other lines. `--glow` is a
  distance in millimetres along the cortical surface, so the glow grows with the brain.
  `--highlight-alpha` and `--glow-alpha` set the two opacities, and `--glow-color` defaults to the
  line's colour. A light line with a dark glow reads as a raised edge.
- In a recipe the settings are `style.highlight`: `{"enabled": true, "threshold": 0.5, "color":
  "#000000", "width": 6, "opacity": 1, "glow": {"radius": 8, "color": "#ffd23f", "opacity": 0.6}}`.
  From Python, pass the same block as `style={"highlight": {...}}`. In the viewer the controls are
  in the **Highlight** group.

## Scripted rendering

Install the package with the renderer from PyPI:

```bash
python -m pip install "comicbrain[render]"
python -m playwright install chromium
```

For development, install an editable checkout instead (`git clone`, then
`python -m pip install -e ".[render,dev]"`). `comicbrain render --example language -o test.png`
checks the installation with a bundled map.

Playwright launches headless Chromium, captures the Three.js canvas and closes it.
Reuse a render session for large batches so Chromium starts only once.

### Command line

```bash
# Default multi-view figure with no intensity or cluster cutoff.
comicbrain render zstat.nii.gz -o figure.png

# Three named views with explicit display thresholds.
comicbrain render zstat.nii.gz -o figure.png \
  --grid 1x3 --views left_lateral,dorsal,right_lateral \
  --threshold 3.1 -k 100 --cmap YlGnBu

# Several independently coloured overlays.
comicbrain render seed.nii.gz network_a.nii.gz network_b.nii.gz \
  --grid 1x3 --views left_lateral,dorsal,right_lateral \
  --cmap Reds,YlGnBu,Purples -o networks.png

# Reuse a browser composition.
comicbrain render faces.nii.gz language.nii.gz \
  --spec figure.json --crop content -o reused.png
```

Run `comicbrain render -h` for all options. Brain images are written as PNG files. Colour bars
are separate by default and can also be exported as SVG.

### Views

`--views` (or `views=` in Python) takes these names, in row order:

- `left_lateral`, `right_lateral`, `left_medial`, `right_medial`: one cortical hemisphere.
- `anterior`, `posterior`, `dorsal`, `ventral`: both hemispheres.
- `subcortical_l`, `subcortical_r`: the subcortex, cerebellum and brainstem of one side, without
  the cortex.
- `cortex_subcort_l`, `cortex_subcort_r`, `cortex_subcort_lm`, `cortex_subcort_rm`: the lateral
  or medial view of one cortical hemisphere, with the subcortex and cerebellum of the
  **opposite** side, and the brainstem, drawn opaque. In a medial view the same-side
  structures would sit in front of the medial surface and hide it. `cortex_subcort_lm`, for example, shows the medial surface of the left hemisphere with the
  right thalamus, basal ganglia and cerebellar hemisphere. Say so in the figure legend, and
  show both sides if laterality matters.
- `cortex_subcort`: a dorsal view of both hemispheres with the subcortex.

The cerebellum appears as a 3D surface, which hides much of its folded cortex. For a detailed
map of the cerebellum, use a flatmap from [SUITPy](https://github.com/DiedrichsenLab/SUITPy).

### Python and notebooks

```python
import comicbrain as cb

fig = cb.render(
    "zstat.nii.gz",
    views=["left_lateral", "dorsal", "right_lateral"],
    grid="1x3",
    threshold=3.1,
    clusterMin=100,
    cmap="YlGnBu",
)
fig.save("figure.png")
```

Evaluating `fig` displays it inline in Jupyter or VS Code. Inputs may be paths, in-memory
nibabel images, or `(array, affine)` pairs. Use one `cb.RenderSession()` for repeated output.

Surface maps and parcel tables have their own keywords, the counterparts of `--surface-map`,
`--parcel-values` and `--parcel-atlas`:

```python
# One file per hemisphere (either may be left out), or one CIFTI dense scalar file.
cb.render(surface_maps={"lh": "lh.effect.func.gii", "rh": "rh.effect.func.gii", "name": "Effect"},
          cmap="RdBu_r", clim=[-3, 3]).save("surface.png")
cb.render(surface_maps={"cifti": "stat.dscalar.nii"}).save("fslr.png")

# One value per parcel: a CSV or TSV path, a dict or a pandas Series.
cb.render(parcel_values="values.csv", parcel_atlas="schaefer400_7").save("parcels.png")
cb.render(parcel_values={"lh_superiorfrontal": 2.1, "rh_precuneus": -1.4},
          parcel_atlas="dk68", cmap="RdBu_r").save("dk68.png")

# A volume, two surface maps and a parcel table in one figure, in that order.
cb.render("zstat.nii.gz", surface_maps=[{"lh": "lh.a.mgh"}, {"lh": "lh.b.mgh"}],
          parcel_values="values.csv", parcel_atlas="dk68",
          cmap=["Reds", "Greens", "Purples", "YlGnBu"]).save("mixed.png")
```

The same inputs and options give the same PNG from Python and from the command line. A parcel table
starts from the command line's defaults: borders of its atlas, a grey (`#cccccc`) cortex and a
threshold that hides only exact zeros. Override them with `threshold` or `style`, for example
`style={"parcellation": {"enabled": False}}`. `comicbrain.parcels.region_names("dk68")` lists the
region names, and `allow_missing=True` corresponds to `--allow-missing-regions`.

The [tutorial notebook](../examples/tutorial.ipynb) works through these calls with the example
maps: one map, several maps in one brain, recipes saved in the browser and a parcel table.
Rendering inside Jupyter needs Comicbrain 1.2.2 or later.

## Reusing a browser figure

`figure.json` records presentation state, not the input data. Reproducing a figure requires
the JSON, the original maps, any custom template assets and a pinned Comicbrain version or commit.
Input order binds maps to the saved overlay-style slots. New recipes keep processing and
display thresholds separately. Automatic colour limits are derived again from replacement
maps; pinned limits remain fixed unless explicitly overridden.

Use `--input-json` descriptions to preserve an arbitrary mixture of volume, surface and
parcel inputs. The browser supplies these descriptions in its copied command; replace the
filename hints with local paths. `render_spec()` accepts matching Python dictionaries.
Explicit CLI style flags override the recipe, while omitted settings stay as saved.

See [Reusing `figure.json`](reusing-figure-json.md) for batch examples and the complete slot
contract.

## Optional local viewer

```bash
python -m pip install comicbrain
comicbrain open
```

This serves the same static application on `localhost` and opens it in your ordinary
browser. It is mainly useful for pinning the viewer to an installed version. It still needs
an internet connection to process maps, because it fetches Pyodide and its scientific packages
from a content delivery network. It is not
more private than the hosted static site, because both process uploaded data locally.

## Scientific and technical limits

- Comicbrain does not perform registration.
- The cortical shell, internal structures and cut anatomy are group templates.
- Volume-to-surface sampling is a display operation, not surface-based inference.
- Cluster sizes are computed at the load threshold. Raising the live threshold does not
  relabel the surviving components.
- Dense continuous maps may use a coarser smooth mesh to protect browser memory.
- Lowering blob opacity sacrifices exact front-to-back sorting where translucent overlays
  intersect.
- WebGL raster output may vary slightly across browsers, operating systems and graphics
  backends even when geometry and configuration are identical.

Command-line and Python rendering also support aligned custom template bundles and a
volume-only mode for non-MNI data. Users remain responsible for the alignment and scientific
meaning of custom assets.

For implementation detail, see [METHODS.md](../METHODS.md). For development installation and
tests, see [CONTRIBUTING.md](../CONTRIBUTING.md).
