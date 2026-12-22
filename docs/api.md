# Python API reference

Everything here is imported from the package:

```python
import comicbrain as cb
```

Rendering needs the `render` extra and Chromium (`python -m pip install "comicbrain[render]"`,
then `python -m playwright install chromium`). The [usage guide](usage.md) introduces the
workflow, and `help(cb.render)` prints each function's signature in a Python session. The
style dictionary (`style=`) takes the keys listed in the
[recipe reference](https://gregetarian.github.io/comic/llms.txt).

## Render a figure

### `cb.render(nifti=None, *, surface_maps=None, parcel_values=None, parcel_atlas=None, ...)`

Renders one figure and returns a [`Figure`](#cbfigure).

`nifti` is a path, a nibabel image, an `(array, affine)` pair, or a list of these for several
maps on one brain. Surface maps and a parcel table can be given in its place or beside it; the
maps are then ordered volumes, surface maps, parcel table. Options that apply to each map (`threshold`, `cmap`, `clusterMin`, `gamma`,
`clim`, `positiveOnly`, `voxels`, `units`, `colormapMode`) take one value for every map or a
list with one value per map.

| Argument | Default | Meaning |
| --- | --- | --- |
| `surface_maps` | `None` | A per-vertex map on fsaverage or HCP fs_LR 32k, as `{"lh": ..., "rh": ...}` (either may be left out; paths or NumPy arrays) or `{"cifti": "map.dscalar.nii"}`, with an optional `"name"`. A list of these gives several maps. |
| `parcel_values` | `None` | One value per region: a CSV or TSV path, a dictionary or a pandas Series. It brings the command line's defaults: borders of the atlas, a grey cortex and a threshold that hides only exact zeros (and RdBu_r with gamma 1 when the table has subcortical rows). |
| `parcel_atlas` | `None` | The atlas that `parcel_values` names regions of, for example `"dk68"`. |
| `allow_missing` | `False` | Accept a cortex and subcortex table that leaves regions out. |
| `out` | `None` | Write the PNG here, with the colour bars beside it as `<name>_colorbars.png`. |
| `grid`, `views` | `"2x4"`, eight views | Rows by columns, and the view names in row order (`"_"` leaves a cell blank). |
| `layout` | `None` | A layout dictionary (from `cb.build_layout` or a recipe), in place of `grid` and `views`. |
| `threshold` | `0` | Display threshold; values below it in magnitude are hidden. With `parcel_values` the default hides exact zeros, and an explicit `0` paints them. |
| `clusterMin` | `0` | Hide clusters smaller than this many voxels. |
| `cmap` | `None` | Colour map name. `None` gives YlGnBu for one map and a different map for each of several (YlGnBu, Reds, Greens, Purples, ...), as on the command line; `"auto"` chooses one from the data. An unknown name raises `ValueError`. |
| `clim` | `None` | `[low, high]` colour limits; automatic when omitted. |
| `gamma` | `None` | Colour scale gamma (the default 0.5 lifts weak values; 1 is linear). |
| `positiveOnly` | `None` | Drop negative values. |
| `voxels` | `None` | `"blocky"`, `"smooth"` or `"surface"`. |
| `colormapMode` | `None` | `"sequential"` or `"diverging"`; chosen from the data when omitted. |
| `names` | `None` | Legend label for each map. |
| `style` | `None` | Any other style settings, as a dictionary. |
| `width`, `height`, `scale` | `1600`, `1000`, `2` | Canvas size in CSS pixels and the pixel multiplier (3200 x 2000 px by default). |
| `background`, `background_alpha` | `"#ffffff"`, `1.0` | Background colour, and its opacity for a transparent PNG. |
| `crop` | `"none"` | `"content"` trims the empty margins. |
| `colorbar` | `True` | Also draw the colour bars. |
| `include_subcortical` | `True` | Draw the subcortex, cerebellum and brainstem. |
| `template` | `None` | A custom template directory made by `cb.bake_template`, or `"none"` for a volume-only figure: the map is meshed in its own space with no anatomical shell, for maps that are not in MNI152 space. |
| `session` | `None` | A `cb.RenderSession` to reuse, so the browser starts once. |

```python
fig = cb.render(cb.example_map("language"), threshold=3.1, positiveOnly=True, voxels="smooth",
                grid="1x3", views=["left_lateral", "dorsal", "right_lateral"], crop="content")
fig.save("language.png")

cb.render(parcel_values={"lh_superiorfrontal": 2.1, "rh_precuneus": -1.4}, parcel_atlas="dk68",
          cmap="RdBu_r").save("parcels.png")
```

### `cb.render_spec(spec, nifti, *, out=None, ...)`

Renders a `figure.json` saved with **Copy CLI** in the browser, and returns a `Figure`. `spec`
is a path or a dictionary, and `nifti` is a path or a list of paths that fill the recipe's
input slots in order. `width`, `height`, `scale`, `background_alpha`, `colorbar`, `crop`,
`names`, `template` and `session` override the recipe when given. See
[Reusing `figure.json`](reusing-figure-json.md).

### `cb.Figure`

The result of a render.

- `fig.png`, `fig.colorbar_png`: the images as PNG bytes (`colorbar_png` is `None` without colour bars).
- `fig.config`: the layout, style and render settings that were used.
- `fig.save(path)`: writes the PNG, and the colour bars to `<name>_colorbars.png`.
- `fig.pil()`: the image as a Pillow image.
- In Jupyter and VS Code, evaluating `fig` displays it inline.

### `cb.Scene(*, grid="2x4", views=None, layout=None, **render_kwargs)`

Builds a figure step by step with one browser held open, for interactive work in a notebook.

- `.add(nifti, **overlay_style)` adds a map with its own options (`cmap=`, `threshold=`, `voxels=` and the other per-map options of `cb.render`).
- `.style(**global_style)` sets options for the whole figure.
- `.grid(grid, views)` or `.layout(layout)` sets the layout.
- `.render(out=None)` returns a `Figure`, and `.save(path)` writes it.
- `.close()` shuts the browser; `with cb.Scene(...) as scene:` does so on exit.

```python
with cb.Scene(grid="1x2", views=["left_lateral", "dorsal"]) as scene:
    scene.add(cb.example_map("faces"), cmap="Purples", threshold=4)
    scene.add(cb.example_map("language"), cmap="YlGnBu", threshold=4)
    scene.save("two_maps.png")
```

## Batches, animations and sweeps

### `cb.RenderSession(*, headless=True, gpu=False, template_dir=None, keep_dirs=False)`

Keeps one headless browser open across many renders. Pass it to `cb.render(..., session=session)`
or `cb.render_spec(..., session=session)`, and close it with `.close()` or a `with` block.
`gpu=True` draws on the machine's graphics hardware, which is usually faster. If Chromium finds
none, it draws in software. A few pixels can differ between the two, so software rendering is the
default. `cb.render_to_png`, `cb.render_orbit` and `cb.render_sweep` also take `gpu`, and the
command-line option is `--gpu`.

```python
with cb.RenderSession() as session:
    for name in cb.EXAMPLE_MAPS:
        cb.render(cb.example_map(name), out=f"{name}.png", threshold=3.1, session=session)
```

Its own methods, `.render(nifti, out_png, *, layout, ...)` and `.orbit(nifti, *, layout, yaws, ...)`,
are the lower-level calls that the functions on this page use. `.render` also takes
`surface_maps` (native fsaverage or fs_LR maps) and `input_maps` (an ordered mix of volume,
surface and parcel inputs); note that its `threshold` defaults to 2.3, whereas `cb.render`
defaults to 0.

### `cb.render_batch(jobs, **session_kwargs)`

Renders a list of jobs in one browser and returns the output paths. Each job is a dictionary
with `nifti`, `out` and the options of `RenderSession.render` (`layout`, `style`, `threshold`
and so on).

### `cb.render_to_png(nifti, out_png, *, template_dir=None, gpu=False, **kwargs)`

One render with the options of `RenderSession.render`, opening and closing its own browser.

### `cb.render_orbit(nifti, out, *, layout, frames=24, degrees=360.0, fps=12, gif=False, ...)`

A turntable: `frames` images of the brain turned through `degrees`, written as
`<stem>_000.png` onwards. `gif=True` also assembles them into a GIF at `out` (needs `imageio`).
Returns the frame paths, or the GIF path.

### `cb.render_sweep(nifti, out, *, layout, param, values, cols=None, ...)`

One panel for each value of `param` (`"threshold"` or `"cluster"`), joined into one PNG grid
at `out`.

### `cb.build_layout(grid, views)`

The layout dictionary for a grid such as `"1x3"` and a list of view names in row order.
`comicbrain render --help` lists the view names.

## Legends and reports

### `cb.colorbar_svg(out, *, colormap, vmin, vmax, units=None, gamma=1, threshold=0, positive_only=False, ...)`

Writes a vector colour bar that matches the PNG bars.

### `cb.region_report(nifti, threshold=2.3, template_dir=None)`

Counts the voxels above `threshold` in each anatomical category and returns them as a
dictionary, for example `{"lh_cortex": 5845, "rh_cortex": 787}`.

## Example data

### `cb.example_map(name="language")` and `cb.EXAMPLE_MAPS`

The path to a bundled Neurosynth z map. `cb.EXAMPLE_MAPS` holds the names: `"language"`,
`"faces"`, `"default_network"` and `"addiction"`.

## Viewer and templates

### `cb.open_viewer(port=8421)`

Serves the browser app from the installed package and opens it, the same app as the hosted
site.

### `cb.bake_template(out_dir, surfaces, *, ...)`

Builds a custom template directory from your own cortical surfaces (and, optionally, a label
volume for the subcortex), for `template=` or `--template`. It needs the `bake` extra.
`help(cb.bake_template)` describes the arguments.

### `cb.Comicbrain` and `cb.Comic`

The template loader used to rebuild the bundled fsaverage assets, a maintainer task.
`cb.Comic` is the same class under the package's former name.
