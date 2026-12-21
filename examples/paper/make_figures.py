"""Rebuild the manuscript's Figures 1 to 4.

    python examples/paper/make_figures.py                    # writes figures/paper_figure{1,2,3,4}.{png,pdf}
    python examples/paper/make_figures.py --field FIELD.csv  # Figure 3 from another field of 100 values
    python examples/paper/make_figures.py --work DIR         # keep the renders in DIR; reuse them next time

Figures 1, 2 and 4 use the four Neurosynth maps bundled with Comicbrain, and Figure 3 the field in
fig2_eigenfield_03.csv beside this script. Every brain image comes from
a command printed in this file and run as written, from a working directory that holds `data/` and
`recipes/`, the layout the manuscript's commands assume:

1. data/: positive-only copies of the bundled maps. Non-finite, negative and sub-2.3 values are
   set to zero, so both tools in Figure 1 receive identical inputs.
2. Figure 1: each map as Nilearn orthogonal glass-brain projections (plot_glass_brain, one
   projection at a time, mirrored where needed so that both columns face the same way) beside
   Comicbrain's smooth geometry. Both use the same colour lookup table, limits and linear scale;
   Comicbrain colours each blob by its peak along the line of sight, the default.
3. Figure 2: (A) the four maps in one Free Canvas composition, rendered from
   recipes/composition.json, which this script writes from COMPOSITION below; (B) the language
   map as exposed voxel faces, a smooth mesh and a cortical projection.
4. Figure 3: a field of 100 values on the Schaefer 100-parcel, 17-network atlas, (A) in five views
   of the pial surface, (B) in lateral views of the very inflated surface and (C) in four views of
   that surface with the parcels at or beyond 0.5 in magnitude outlined, rendered from
   recipes/parcels_pial.json, recipes/parcels_veryinflated.json and recipes/parcels_highlight.json.
   The field holds one value per
   line, in the atlas's region order with the left hemisphere first; it is a display example with
   no biological interpretation, and --field replaces it. The script writes a copy with region
   names, which the commands read, and renders the views again when that copy changes.
5. Figure 4: the language map at two display thresholds, in the views of Figure 1. (A) One copy at the
   strict threshold, opaque and outlined in black (recipes/one_threshold.json); (B) the same copy
   over a second copy of the map at the lenient threshold, drawn at 40% opacity
   (recipes/two_thresholds.json).

The plates are laid out in headless Chromium, as the tutorial figures are, with titles, labels and
legends in Computer Modern (examples/fonts). Legends are drawn from the same lookup tables and gamma
as the renders.
"""
import argparse
import base64
import html
import io
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(HERE.parent))
from figure_fonts import font_css, SERIF  # noqa: E402

DEFAULTS = ROOT / "comicbrain" / "web" / "data" / "defaults"
LUTS = json.loads((ROOT / "comicbrain" / "web" / "data" / "colormaps.json").read_text())["maps"]
THRESHOLD = 2.3
BELOW = (198, 198, 198)           # legend colour for values below the display cutoff
# The published line style: uniform 3.5 px fold lines at an edge threshold of 0.018, with the outer
# contour as wide as the fold lines. These were the command line's defaults when the figures were
# made. Fold lines are now tapered by default, so every recipe and command below sets this style.
FOLD_LINES = {"width": 3.5, "threshold": 0.018, "stroke": "uniform"}

# key, label, colormap, upper colour limit. Figure 2 composes them in this order.
MAPS = [
    ("faces", "Faces", "Purples", 21),
    ("addiction", "Addiction", "Reds", 9.5),
    ("default_network", "Default network", "Greens", 12),
    ("language", "Language", "YlGnBu", 16),
]
FIG1_ORDER = ["language", "addiction", "default_network", "faces"]


def fig1_command(key, cmap, hi):
    return (f"comicbrain render data/{key}_positive.nii.gz \\\n"
            f"  --spec recipes/glass_views.json --cmap {cmap} --clim 0,{hi:g} \\\n"
            f"  --crop content -o fig1_{key}.png")


# Figure 1, Comicbrain column: sagittal, coronal and axial views of the glass cortex with the
# subcortex, cerebellum and brainstem in place. The sagittal view shows the left hemisphere.
GLASS_VIEWS = [("left_lateral", "lh"), ("anterior", "both"), ("dorsal", "both")]


def glass_views_recipe():
    panels = [{"id": f"p{i}", "title": plane.replace("_", " ").capitalize(), "camera": {"plane": plane},
               "cell": {"row": 0, "col": i}, "framing": {"fit": "shared"},
               "content": {"roles": ["cortex", "anatomy", "voxel"], "hemisphere": hemi}}
              for i, (plane, hemi) in enumerate(GLASS_VIEWS)]
    return {
        "layout": {"grid": {"rows": 1, "cols": 3, "rowWeights": [1], "colWeights": [1, 1, 1]}, "panels": panels},
        "style": {"threshold": THRESHOLD, "positiveOnly": True, "gamma": 1,
                  "voxel": {"representation": "smooth", "clusterMin": 0},
                  "glass": {"maxOpacity": 1, "minOpacity": 0}, "outline": dict(FOLD_LINES)},
        "render": {"width": 2400, "height": 800, "background": "#ffffff", "colorbar": False},
        "inputs": [{"slot": 1, "type": "volume", "name": "map_positive.nii.gz", "label": "Map",
                    "processingThreshold": THRESHOLD}],
    }


FIG2A_COMMAND = """comicbrain render data/faces_positive.nii.gz \\
  data/addiction_positive.nii.gz \\
  data/default_network_positive.nii.gz \\
  data/language_positive.nii.gz \\
  --spec recipes/composition.json --scale 2 \\
  --no-colorbar -o composition.png"""

FIG2B = [("blocky", "Exposed voxel faces"), ("smooth", "Smooth mesh"), ("surface", "Cortical projection")]


def fig2b_command(voxels):
    return (f"comicbrain render data/language_positive.nii.gz \\\n"
            f"  --voxels {voxels} --cmap YlGnBu --clim 0,16 --gamma 0.5 \\\n"
            f"  --threshold {THRESHOLD} -k 0 --positive-only --cortex-alpha 1 \\\n"
            f"  --line-w {FOLD_LINES['width']:g} --edge-thr {FOLD_LINES['threshold']:g} --line-style {FOLD_LINES['stroke']} \\\n"
            f"  --grid 1x1 --views left_lateral --width 1000 --height 800 \\\n"
            f"  --scale 2 --crop content --no-colorbar -o language_{voxels}.png")


# Figure 2A: five Free Canvas panels, as fractions of the canvas (x, y from the top left). Each
# side panel shows one cortical hemisphere with the brainstem and the opaque contralateral
# subcortex and cerebellum in front of it (the cortex_subcort_* views).
CANVAS = (2400, 1500)
COMPOSITION = [
    ("cortex_subcort_l", "Left lateral", (0.00, 0.00, 0.31, 0.50)),
    ("cortex_subcort_lm", "Left medial", (0.00, 0.50, 0.31, 0.50)),
    ("dorsal", "Dorsal", (0.31, 0.00, 0.38, 1.00)),
    ("cortex_subcort_r", "Right lateral", (0.69, 0.00, 0.31, 0.50)),
    ("cortex_subcort_rm", "Right medial", (0.69, 0.50, 0.31, 0.50)),
]


def composition_recipe():
    from comicbrain.render import resolve_view
    panels = []
    for index, (view, title, (x, y, w, h)) in enumerate(COMPOSITION):
        plane, content, _ = resolve_view(view)
        panels.append({"id": f"p{index}", "title": title, "camera": {"plane": plane},
                       "content": content, "place": {"x": x, "y": y, "w": w, "h": h, "z": index}})
    return {
        "layout": {"mode": "free", "canvas": {"w": CANVAS[0], "h": CANVAS[1], "bgAlpha": 1}, "panels": panels},
        "style": {
            "threshold": THRESHOLD, "positiveOnly": True, "gamma": 0.5,
            "voxel": {"representation": "smooth", "clusterMin": 0,
                      "edges": {"enabled": True, "mode": "outer", "width": 1.6, "opacity": 1}},
            "glass": {"maxOpacity": 1, "minOpacity": 0}, "outline": dict(FOLD_LINES),
            "overlays": [{"colormap": cmap, "clim": [0, hi]} for _, _, cmap, hi in MAPS],
        },
        "render": {"width": CANVAS[0], "height": CANVAS[1], "background": "#ffffff", "colorbar": False},
        "inputs": [{"slot": i + 1, "type": "volume", "name": f"{key}_positive.nii.gz", "label": label,
                    "processingThreshold": THRESHOLD} for i, (key, label, _, _) in enumerate(MAPS)],
    }


# Figure 3: one value per parcel of the Schaefer 100-parcel, 17-network atlas, on a linear RdBu_r
# scale from -1 to 1. Cortex only; parcel boundaries and fold lines are drawn as separate lines,
# and the medial wall, which has no parcel, is a neutral grey.
FIELD = HERE / "fig2_eigenfield_03.csv"
FIELD_ATLAS = "schaefer100_17"
FIELD_TABLE = "data/eigenfield_schaefer100_17_named.csv"
FIELD_IMAGES = (("parcels_pial.json", "parcels_pial.png"), ("parcels_veryinflated.json", "parcels_veryinflated.png"),
                ("parcels_highlight.json", "parcels_highlight.png"))
FIELD_CMAP, FIELD_LIMITS = "RdBu_r", (-1, 1)
MEDIAL_WALL = "#dcdcdc"


def fig3_command(recipe, out):
    return ("comicbrain render \\\n"
            f"  --parcel-values {FIELD_TABLE} \\\n"
            f"  --parcel-atlas {FIELD_ATLAS} \\\n"
            f"  --spec recipes/{recipe} --scale 2 \\\n"
            f"  --no-colorbar -o {out}")


# Figure 3A: the five views of Figure 2A in the same places, without the subcortex.
FIG3A = [("left_lateral", "Left lateral"), ("left_medial", "Left medial"), ("dorsal", "Dorsal"),
         ("right_lateral", "Right lateral"), ("right_medial", "Right medial")]
FIG3B = [("left_lateral", "Left lateral"), ("right_lateral", "Right lateral")]
# Figure 3C: the parcels at or beyond HIGHLIGHT in magnitude, outlined. Neighbouring parcels beyond
# it share one outline, and a glow fades outwards from the line over GLOW_MM of cortical surface.
FIG3C = [("left_lateral", "Left lateral"), ("left_medial", "Left medial"),
         ("right_medial", "Right medial"), ("right_lateral", "Right lateral")]
HIGHLIGHT, GLOW_MM = 0.5, 7


def parcel_style(surface):
    return {"cortexSurface": surface, "colormap": FIELD_CMAP, "clim": list(FIELD_LIMITS), "gamma": 1,
            "positiveOnly": False, "threshold": 1e-9,      # hides only the exact zeros of the medial wall
            "voxel": {"representation": "surface", "clusterMin": 0, "surfaceBase": MEDIAL_WALL},
            "parcellation": {"enabled": True, "atlas": FIELD_ATLAS},
            "glass": {"maxOpacity": 0.09}, "outline": dict(FOLD_LINES)}


def parcel_input():
    return [{"slot": 1, "type": "parcel", "name": Path(FIELD_TABLE).name, "label": "Field",
             "atlas": FIELD_ATLAS}]


def parcels_pial_recipe():
    from comicbrain.render import resolve_view
    panels = []
    for index, ((view, title), (_, _, place)) in enumerate(zip(FIG3A, COMPOSITION)):
        plane, content, _ = resolve_view(view)
        x, y, w, h = place
        panels.append({"id": f"p{index}", "title": title, "camera": {"plane": plane},
                       "content": content, "place": {"x": x, "y": y, "w": w, "h": h, "z": index}})
    return {
        "layout": {"mode": "free", "canvas": {"w": CANVAS[0], "h": CANVAS[1], "bgAlpha": 1}, "panels": panels},
        "style": parcel_style("pial"),
        "render": {"width": CANVAS[0], "height": CANVAS[1], "background": "#ffffff", "colorbar": False},
        "inputs": parcel_input(),
    }


def parcels_veryinflated_recipe():
    from comicbrain.render import resolve_view
    panels = []
    for index, (view, title) in enumerate(FIG3B):
        plane, content, _ = resolve_view(view)
        panels.append({"id": f"p{index}", "title": title, "camera": {"plane": plane},
                       "cell": {"row": 0, "col": index}, "framing": {"fit": "shared"}, "content": content})
    return {
        "layout": {"grid": {"rows": 1, "cols": 2, "rowWeights": [1], "colWeights": [1, 1]}, "panels": panels},
        "style": parcel_style("veryinflated"),
        "render": {"width": 2000, "height": 800, "background": "#ffffff", "colorbar": False},
        "inputs": parcel_input(),
    }


def parcels_highlight_recipe():
    from comicbrain.render import resolve_view
    panels = []
    for index, (view, title) in enumerate(FIG3C):
        plane, content, _ = resolve_view(view)
        panels.append({"id": f"p{index}", "title": title, "camera": {"plane": plane},
                       "cell": {"row": 0, "col": index}, "framing": {"fit": "shared"}, "content": content})
    style = parcel_style("veryinflated")
    style["highlight"] = {"enabled": True, "threshold": HIGHLIGHT, "color": "#000000", "width": 7, "opacity": 1,
                          "glow": {"radius": GLOW_MM, "color": "#000000", "opacity": 0.55}}
    return {
        "layout": {"grid": {"rows": 1, "cols": 4, "rowWeights": [1], "colWeights": [1, 1, 1, 1]}, "panels": panels},
        "style": style,
        "render": {"width": 3600, "height": 720, "background": "#ffffff", "colorbar": False},
        "inputs": parcel_input(),
    }


def write_field_table(field, work):
    """Name each value of `field` (one per line, in the atlas's region order) and write the
    `region,value` table that --parcel-values reads. Renders of an earlier table are removed, so a
    new field is never laid out with old images."""
    from comicbrain import parcels
    names = json.loads((ROOT / "comicbrain" / "web" / "data" / "parcels" / f"{FIELD_ATLAS}.json").read_text())["names"]
    rows = [line.strip() for line in Path(field).read_text().splitlines() if line.strip()]
    try:
        values = np.array([float(row.split(",")[-1]) for row in rows])
    except ValueError as e:
        raise SystemExit(f"{field}: expected one number per line ({e})")
    if len(values) != len(names):
        raise SystemExit(f"{field}: {len(values)} values for the {len(names)} parcels of {FIELD_ATLAS}")
    if not np.isfinite(values).all() or (values == 0).any():
        raise SystemExit(f"{field}: every value must be finite and non-zero (zero marks the medial wall)")
    table = work / FIELD_TABLE
    before = table.read_bytes() if table.exists() else None
    table.parent.mkdir(parents=True, exist_ok=True)
    parcels.write_value_table(parcels.model_vector_to_table(values, names, atlas=FIELD_ATLAS), table)
    if table.read_bytes() != before:
        for _, image in FIELD_IMAGES:
            (work / image).unlink(missing_ok=True)


# Figure 4: the language map twice, at a strict and a lenient display threshold. The strict copy is
# the first overlay, so it is on top where the two copies meet; it is opaque and outlined in black.
# In B the lenient copy, drawn at 40% opacity, shows the values between the two thresholds around it.
STRICT, LENIENT, SEE_THROUGH = 8, THRESHOLD, 0.4
FIG4 = (("one_threshold.json", "fig4_one.png", 1), ("two_thresholds.json", "fig4_two.png", 2))


def fig4_command(recipe, out, copies):
    maps = " \\\n  ".join(["data/language_positive.nii.gz"] * copies)
    return (f"comicbrain render {maps} \\\n"
            f"  --spec recipes/{recipe} --scale 2 \\\n"
            f"  --crop content -o {out}")


def thresholds_recipe(copies):
    """Figure 4: the views of Figure 1 with the language map at the strict threshold and, with two
    copies, a see-through copy at the lenient threshold under it."""
    recipe = glass_views_recipe()
    recipe["style"]["gamma"] = 0.5
    levels = [(STRICT, {"edges": {"enabled": True, "mode": "outer", "color": "#000000", "width": 3}}),
              (LENIENT, {"opacity": SEE_THROUGH, "edges": {"enabled": False}})][:copies]
    recipe["style"]["overlays"] = [{"colormap": "YlGnBu", "clim": [0, 16], "threshold": t, "voxel": voxel}
                                   for t, voxel in levels]
    recipe["inputs"] = [{"slot": i + 1, "type": "volume", "name": "language_positive.nii.gz",
                         "label": f"Language, {t:g} and above", "processingThreshold": t}
                        for i, (t, _) in enumerate(levels)]
    return recipe


# --- inputs ------------------------------------------------------------------------------------
def prepare_inputs(data_dir):
    """Positive-only copies of the bundled maps: values that are non-finite, negative or below
    the display cutoff become zero."""
    import nibabel as nib
    data_dir.mkdir(parents=True, exist_ok=True)
    for key, *_ in MAPS:
        out = data_dir / f"{key}_positive.nii.gz"
        if out.exists():
            continue
        img = nib.load(DEFAULTS / f"{key}.nii.gz")
        values = np.asarray(img.dataobj, dtype=np.float32)
        values[~np.isfinite(values) | (values < THRESHOLD)] = 0
        nib.save(nib.Nifti1Image(values, img.affine), out)


def run(command, work):
    print(f"[run] {command.splitlines()[0]} ...", flush=True)
    done = subprocess.run(["bash", "-euo", "pipefail", "-c", command], cwd=work, capture_output=True, text=True)
    if done.returncode:
        raise RuntimeError(f"command failed:\n{command}\n{done.stdout}\n{done.stderr}")


# --- images ------------------------------------------------------------------------------------
def png_uri(image):
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def crop_content(image, pad=4):
    """Crop to the non-white content plus `pad` pixels."""
    from PIL import Image
    rgb = np.asarray(image.convert("RGB"), dtype=np.int16)
    ys, xs = np.nonzero((rgb < 250).any(axis=2))
    box = (max(xs.min() - pad, 0), max(ys.min() - pad, 0),
           min(xs.max() + pad + 1, rgb.shape[1]), min(ys.max() + pad + 1, rgb.shape[0]))
    return image.crop(box) if isinstance(image, Image.Image) else image


def canvas_labels(image, panels, titles, pad=8):
    """Crop a Free Canvas render to its content and label each panel just above its brain.

    `panels` are (x, y, w, h) fractions of the uncropped canvas. Each label is centred on its
    panel's content and placed above the content's top edge, so a short brain in a tall panel
    keeps its label close. Labels whose brains start within `snap` of the canvas height of each
    other share the higher line. Returns the cropped image and the labels' HTML."""
    rgb = np.asarray(image.convert("RGB"), dtype=np.int16)
    ink = (rgb < 250).any(axis=2)
    height, width = ink.shape
    ys, xs = np.nonzero(ink)
    x0, y0 = max(xs.min() - pad, 0), max(ys.min() - pad, 0)
    x1, y1 = min(xs.max() + pad + 1, width), min(ys.max() + pad + 1, height)
    spots = []
    for x, y, w, h in panels:
        left, top = round(x * width), round(y * height)
        py, px = np.nonzero(ink[top:round((y + h) * height), left:round((x + w) * width)])
        spots.append((left + (px.min() + px.max() + 1) / 2, top + py.min()))
    snap = 0.02 * height
    labels = "".join(
        f'<div class="view" style="left:{100 * (cx - x0) / (x1 - x0):.2f}%;'
        f'top:{100 * (min(t for _, t in spots if abs(t - top) < snap) - y0) / (y1 - y0):.2f}%">'
        f'{html.escape(title)}</div>' for (cx, top), title in zip(spots, titles))
    return image.crop((x0, y0, x1, y1)), labels


def split_columns(image, parts):
    """Split a cropped 1xN render into its N brains at the widest blank gaps."""
    rgb = np.asarray(image.convert("RGB"), dtype=np.int16)
    blank = ~(rgb < 250).any(axis=(0, 2))
    runs, start = [], None
    for x, b in enumerate(blank):
        if b and start is None:
            start = x
        elif not b and start is not None:
            runs.append((x - start, start, x))
            start = None
    cuts = sorted(sorted(runs, reverse=True)[:parts - 1], key=lambda r: r[1])
    if len(cuts) != parts - 1:
        raise RuntimeError("could not find the gaps between the brains")
    edges = [0] + [(a + b) // 2 for _, a, b in cuts] + [rgb.shape[1]]
    return [crop_content(image.crop((edges[i], 0, edges[i + 1], rgb.shape[0]))) for i in range(parts)]


def lut_rgb(name, t):
    """Colours at positions t in [0, 1], interpolated as core/colormap.js sampleLUT does."""
    lut = np.asarray(LUTS[name]["lut"], dtype=float)
    x = np.clip(t, 0, 1) * (len(lut) - 1)
    i = np.minimum(np.floor(x).astype(int), len(lut) - 2)
    f = (x - i)[..., None]
    return lut[i] + (lut[i + 1] - lut[i]) * f


def colour_bar(name, hi, gamma, width=1200, height=60):
    """A legend strip, linear in value from 0 to hi: grey below the cutoff, then the lookup
    table at (value / hi) ** gamma, as Comicbrain maps a value with an explicit 0..hi limit."""
    from PIL import Image
    v = (np.arange(width) + 0.5) / width * hi
    rgb = lut_rgb(name, (v / hi) ** gamma) * 255
    rgb[v < THRESHOLD] = BELOW
    row = np.round(rgb).astype(np.uint8)[None, :, :]
    return Image.fromarray(np.repeat(row, height, axis=0))


def threshold_bar(copies, width=1200, height=60):
    """Figure 4's legend strip, linear in value from 0 to 16 (YlGnBu, gamma 0.5): grey below the
    lowest threshold shown, then, with two copies, the translucent copy's colours over white up to
    the strict threshold, and the full lookup table above it. Both faces of a translucent blob are
    drawn, each at the overlay's opacity, so its colour covers 1 - (1 - 0.4)^2 = 64% of the white."""
    from PIL import Image
    v = (np.arange(width) + 0.5) / width * 16
    rgb = lut_rgb("YlGnBu", (v / 16) ** 0.5) * 255
    pale = v < STRICT
    if copies == 2:
        cover = 1 - (1 - SEE_THROUGH) ** 2
        rgb[pale] = cover * rgb[pale] + (1 - cover) * 255
        pale = v < LENIENT
    rgb[pale] = BELOW
    row = np.round(rgb).astype(np.uint8)[None, :, :]
    return Image.fromarray(np.repeat(row, height, axis=0))


def signed_bar(name, lo, hi, width=1200, height=60):
    """A legend strip, linear in value from lo to hi, through the whole lookup table."""
    from PIL import Image
    v = lo + (np.arange(width) + 0.5) / width * (hi - lo)
    row = np.round(lut_rgb(name, (v - lo) / (hi - lo)) * 255).astype(np.uint8)[None, :, :]
    return Image.fromarray(np.repeat(row, height, axis=0))


def nilearn_views(path, name, hi):
    """Sagittal, coronal and axial glass-brain projections of one map, oriented as Comicbrain's
    left_lateral, anterior and dorsal views: Nilearn draws its sagittal projection with anterior
    to the right and its coronal one with the left hemisphere on the left, so both are mirrored."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.colors import ListedColormap
    from nilearn import plotting
    from PIL import Image, ImageOps
    cmap = ListedColormap(np.asarray(LUTS[name]["lut"]), name=name)
    views = []
    for mode, mirror in (("x", True), ("y", True), ("z", False)):
        fig = plt.figure(figsize=(3.2, 3.2))
        plotting.plot_glass_brain(str(path), display_mode=mode, threshold=THRESHOLD, vmin=0, vmax=hi,
                                  cmap=cmap, colorbar=False, annotate=False, plot_abs=False,
                                  symmetric_cbar=False, resampling_interpolation="nearest", figure=fig)
        buf = io.BytesIO()
        fig.savefig(buf, format="png", dpi=400, facecolor="white")
        plt.close(fig)
        image = crop_content(Image.open(buf).convert("RGB"))
        views.append(ImageOps.mirror(image) if mirror else image)
    return views


# --- pages -------------------------------------------------------------------------------------
BASE_CSS = """
@page { margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; background: #fff; }
body { width: 180mm; padding: 2.5mm 2mm 2mm; color: #111; font-family: %s;
       font-kerning: normal; text-rendering: geometricPrecision; }
.letter { font-weight: 700; font-size: 11pt; margin-right: 2.2mm; }
.title { font-weight: 700; font-size: 10pt; }
.sub { font-style: italic; font-size: 8pt; color: #444; margin-top: .4mm; }
.bar { position: relative; }
.bar img { display: block; width: 100%%; height: 2.2mm; outline: .12mm solid #333; }
.ticks { position: relative; height: 3.4mm; font-size: 7pt; color: #222; }
.ticks span { position: absolute; top: .5mm; transform: translateX(-50%%); white-space: nowrap; }
.ticks span::before { content: ''; position: absolute; left: 50%%; top: -.55mm; height: .5mm;
                      border-left: .12mm solid #333; }
.key { margin-top: 3.4mm; padding-top: 1.6mm; border-top: .12mm solid #c9c9c9; font-size: 7pt; color: #444;
       line-height: 1.35; }
.key i { font-style: italic; }
""" % SERIF


def ticks_html(hi):
    """Ticks at 0, the upper limit and a whole number near the middle (9.5 gives 0, 5, 9.5)."""
    return "".join(f'<span style="left:{100 * v / hi:.3f}%">{v:g}</span>' for v in (0, round(hi / 2), hi))


def bar_html(name, hi, gamma, width_mm):
    return (f'<div class="bar" style="width:{width_mm}mm"><img src="{png_uri(colour_bar(name, hi, gamma))}">'
            f'<div class="ticks">{ticks_html(hi)}</div></div>')


def figure1_html(work):
    from PIL import Image
    css = BASE_CSS + """
.heads, .brains { display: grid; grid-template-columns: 1fr 1fr; column-gap: 7mm; }
.head { display: flex; flex-direction: column; }
.head .top { display: flex; align-items: baseline; }
.row { margin-top: 2.6mm; }
.rowhead { display: flex; align-items: flex-start; column-gap: 5mm; margin-bottom: 1.6mm; }
.name { font-weight: 700; font-size: 9pt; width: 27mm; line-height: 2.6mm; }
.trip { display: flex; align-items: center; justify-content: space-between; height: 25mm; }
.trip img { height: 100%; width: auto; display: block; }
.rule { border-top: .12mm solid #c9c9c9; margin-bottom: 2.6mm; }
"""
    heads = ('<div class="heads">'
             '<div class="head"><div class="top"><span class="letter">A</span><span class="title">Nilearn</span></div>'
             '<div class="sub">Maximum-intensity projections</div></div>'
             '<div class="head"><div class="top"><span class="letter">B</span><span class="title">Comicbrain</span></div>'
             '<div class="sub">Smooth geometry, coloured by each blob’s peak along the line of sight</div></div></div>')
    rows = []
    for index, key in enumerate(FIG1_ORDER):
        _, label, cmap, hi = next(m for m in MAPS if m[0] == key)
        nl = nilearn_views(work / "data" / f"{key}_positive.nii.gz", cmap, hi)
        cb = split_columns(crop_content(Image.open(work / f"fig1_{key}.png").convert("RGB")), 3)
        trips = "".join('<div class="trip">' + "".join(f'<img src="{png_uri(im)}">' for im in views) + "</div>"
                        for views in (nl, cb))
        rows.append(f'<div class="row">{"<div class=rule></div>" if index else ""}'
                    f'<div class="rowhead"><span class="name">{html.escape(label)}</span>'
                    f'{bar_html(cmap, hi, 1, 46)}</div><div class="brains">{trips}</div></div>')
    key = (f'<div class="key">Grey: below the display threshold of {THRESHOLD:g}. '
           '<i>Sagittal</i>: anterior at left; Comicbrain shows the left hemisphere, Nilearn projects both. '
           '<i>Coronal</i>: right hemisphere at left. <i>Axial</i>: left hemisphere at left.</div>')
    return (f'<!doctype html><html><head><meta charset="utf-8"><style>{font_css()}{css}</style></head>'
            f'<body>{heads}{"".join(rows)}{key}</body></html>')


def figure2_html(work):
    from PIL import Image
    css = BASE_CSS + """
.section { display: flex; align-items: baseline; margin-bottom: 1mm; }
.canvas { position: relative; width: 100%; margin-top: 5mm; }
.canvas img { display: block; width: 100%; }
.view { position: absolute; transform: translate(-50%, calc(-100% - 1.2mm)); font-size: 7.5pt; color: #333;
        white-space: nowrap; }
.legends { display: grid; grid-template-columns: repeat(4, 1fr); column-gap: 5mm; margin: 3mm 2mm 0; }
.legend .name { font-size: 8pt; font-weight: 700; margin-bottom: .8mm; }
.reps { display: grid; grid-template-columns: repeat(3, 1fr); column-gap: 4mm; margin-top: 1.5mm; }
.rep { display: flex; flex-direction: column; align-items: center; }
.rep img { height: 34mm; width: auto; max-width: 100%; object-fit: contain; display: block; }
.rep .cap { font-size: 8pt; margin-top: 1mm; }
.gap { height: 5mm; }
"""
    canvas, labels = canvas_labels(Image.open(work / "composition.png").convert("RGB"),
                                   [box for _, _, box in COMPOSITION], [t for _, t, _ in COMPOSITION])
    legends = "".join(f'<div class="legend"><div class="name">{html.escape(label)}</div>{bar_html(cmap, hi, 0.5, 38)}</div>'
                      for _, label, cmap, hi in MAPS)
    reps = "".join(f'<div class="rep"><img src="{png_uri(crop_content(Image.open(work / f"language_{v}.png").convert("RGB")))}">'
                   f'<div class="cap">{cap}</div></div>' for v, cap in FIG2B)
    return (f'<!doctype html><html><head><meta charset="utf-8"><style>{font_css()}{css}</style></head><body>'
            f'<div class="section"><span class="letter">A</span><span class="title">Four maps in one composition</span></div>'
            f'<div class="canvas"><img src="{png_uri(canvas)}">{labels}</div>'
            f'<div class="legends">{legends}</div>'
            f'<div class="key" style="margin-top:2.4mm">Positive values only, gamma 0.5 and outer blob outlines. '
            f'Grey: below the display threshold of {THRESHOLD:g}. Each side panel shows one cortical hemisphere with '
            'the brainstem and the opaque subcortex and cerebellum of the other side.</div><div class="gap"></div>'
            f'<div class="section"><span class="letter">B</span><span class="title">Three representations of the language map</span></div>'
            f'<div class="reps">{reps}</div></body></html>')


def figure3_html(work):
    from PIL import Image
    lo, hi = FIELD_LIMITS
    css = BASE_CSS + """
.section { display: flex; align-items: baseline; margin-bottom: .6mm; }
.canvas { position: relative; width: 100%; margin-top: 5.5mm; }
.canvas img { display: block; width: 100%; }
.view { position: absolute; transform: translate(-50%, calc(-100% - 1.2mm)); font-size: 7.5pt; color: #333;
        white-space: nowrap; }
.legend { width: 52mm; margin: 3mm auto 0; }
.legend .name { font-size: 8pt; font-weight: 700; margin-bottom: .8mm; text-align: center; }
.pair { display: flex; justify-content: center; column-gap: 10mm; margin-top: 2mm; }
.pair .one { display: flex; flex-direction: column; align-items: center; }
.pair img { height: 34mm; width: auto; display: block; }
.pair .cap { font-size: 7.5pt; color: #333; margin-top: 1mm; }
.four { display: flex; justify-content: space-between; margin-top: 2mm; }
.four .one { display: flex; flex-direction: column; align-items: center; }
.four img { height: 25mm; width: auto; display: block; }
.four .cap { font-size: 7.5pt; color: #333; margin-top: 1mm; }
.gap { height: 5mm; }
"""
    canvas, labels = canvas_labels(Image.open(work / "parcels_pial.png").convert("RGB"),
                                   [box for _, _, box in COMPOSITION], [t for _, t in FIG3A])
    ticks = "".join(f'<span style="left:{100 * (v - lo) / (hi - lo):.3f}%">{"−" if v < 0 else ""}{abs(v):g}</span>'
                    for v in (lo, 0, hi))
    legend = (f'<div class="legend"><div class="name">Field value</div><div class="bar">'
              f'<img src="{png_uri(signed_bar(FIELD_CMAP, lo, hi))}"><div class="ticks">{ticks}</div></div></div>')
    pair = "".join(f'<div class="one"><img src="{png_uri(im)}"><div class="cap">{cap}</div></div>'
                   for im, (_, cap) in zip(split_columns(crop_content(Image.open(work / "parcels_veryinflated.png")
                                                                       .convert("RGB")), 2), FIG3B))
    four = "".join(f'<div class="one"><img src="{png_uri(im)}"><div class="cap">{cap}</div></div>'
                   for im, (_, cap) in zip(split_columns(crop_content(Image.open(work / "parcels_highlight.png")
                                                                       .convert("RGB")), 4), FIG3C))
    return (f'<!doctype html><html><head><meta charset="utf-8"><style>{font_css()}{css}</style></head><body>'
            f'<div class="section"><span class="letter">A</span><span class="title">One value per cortical parcel</span></div>'
            f'<div class="sub">Schaefer 100 parcels in 17-network order, on the pial surface</div>'
            f'<div class="canvas"><img src="{png_uri(canvas)}">{labels}</div>{legend}<div class="gap"></div>'
            f'<div class="section"><span class="letter">B</span><span class="title">The same values on the very inflated surface</span></div>'
            f'<div class="pair">{pair}</div><div class="gap"></div>'
            f'<div class="section"><span class="letter">C</span><span class="title">Parcels at or beyond ±{HIGHLIGHT:g}, outlined</span></div>'
            f'<div class="four">{four}</div>'
            f'<div class="key">Linear scale from −1 to 1. Grey: the medial wall, which has no parcel. '
            'Thin lines mark parcel boundaries and heavier lines the cortical folds (in B and C, the central sulcus and the lateral fissure). '
            f'In C a black line with a glow encloses each group of neighbouring parcels whose values are {HIGHLIGHT:g} or more in magnitude.</div></body></html>')


def figure4_html(work):
    from PIL import Image
    css = BASE_CSS + """
.row + .row { margin-top: 4mm; padding-top: 3mm; border-top: .12mm solid #c9c9c9; }
.rowhead { display: flex; justify-content: space-between; align-items: flex-start; }
.section { display: flex; align-items: baseline; }
.bar .high { position: absolute; top: 0; right: 0; height: 2.2mm; box-sizing: border-box;
             border: .3mm solid #000; }
.trip { display: flex; align-items: center; justify-content: space-around; height: 40mm; margin-top: 3mm; }
.trip img { height: 100%; width: auto; display: block; }
"""
    heads = (("One threshold", f"Values of {STRICT:g} and above, opaque and outlined in black"),
             ("Two thresholds", f"The copy in A over a second copy of the map at {LENIENT:g} and above, "
                                f"drawn at {100 * SEE_THROUGH:g}% opacity"))
    rows = []
    for letter, (title, sub), (_, image, copies) in zip("AB", heads, FIG4):
        cuts = (0, STRICT, 16) if copies == 1 else (0, LENIENT, STRICT, 16)
        ticks = "".join(f'<span style="left:{100 * v / 16:.3f}%">{v:g}</span>' for v in cuts)
        bar = (f'<div class="bar" style="width:52mm"><img src="{png_uri(threshold_bar(copies))}">'
               f'<div class="high" style="left:{100 * STRICT / 16:.3f}%"></div><div class="ticks">{ticks}</div></div>')
        views = split_columns(crop_content(Image.open(work / image).convert("RGB")), 3)
        trip = '<div class="trip">' + "".join(f'<img src="{png_uri(im)}">' for im in views) + "</div>"
        rows.append(f'<div class="row"><div class="rowhead"><div><div class="section"><span class="letter">{letter}</span>'
                    f'<span class="title">{title}</span></div><div class="sub">{html.escape(sub)}</div></div>{bar}</div>'
                    f'{trip}</div>')
    key = ('<div class="key">The positive Neurosynth language map, prepared as in Figure 1, on the YlGnBu scale '
           'from 0 to 16 with gamma 0.5. Grey: below the lowest threshold shown. In B, the pale legend segment '
           'shows the translucent copy’s colours over white. The views are those of Figure 1: left lateral, '
           'anterior and dorsal.</div>')
    return (f'<!doctype html><html><head><meta charset="utf-8"><style>{font_css()}{css}</style></head>'
            f'<body>{"".join(rows)}{key}</body></html>')


def export(page_html, out_dir, stem, scale):
    from playwright.sync_api import sync_playwright
    out_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 700, "height": 900}, device_scale_factor=scale)
        page.set_content(page_html, wait_until="load")
        page.evaluate("document.fonts.ready")
        box = page.evaluate("(() => { const r = document.body.getBoundingClientRect(); return [r.width, r.height]; })()")
        page.locator("body").screenshot(path=str(out_dir / f"{stem}.png"))
        page.pdf(path=str(out_dir / f"{stem}.pdf"), width=f"{box[0]}px", height=f"{box[1] + 1}px",
                 print_background=True)
        browser.close()
    print(f"Wrote {out_dir / stem}.png and .pdf ({box[0] * 25.4 / 96:.0f} x {box[1] * 25.4 / 96:.0f} mm)")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out", default=str(ROOT / "figures"), help="output directory")
    parser.add_argument("--scale", type=float, default=6, help="PNG pixels per CSS pixel (6 is about 560 dpi)")
    parser.add_argument("--work", default=None,
                        help="render in this directory and keep the renders; images it already holds are reused")
    parser.add_argument("--only", choices=["1", "2", "3", "4"], default=None, help="build one figure")
    parser.add_argument("--field", default=str(FIELD),
                        help="Figure 3's field: one value per line for the 100 parcels of schaefer100_17, "
                             "in the atlas's order (left hemisphere first); default: the bundled fig2_eigenfield_03.csv")
    args = parser.parse_args()

    recipes = {"glass_views.json": glass_views_recipe(), "composition.json": composition_recipe(),
               "parcels_pial.json": parcels_pial_recipe(), "parcels_veryinflated.json": parcels_veryinflated_recipe(),
               "parcels_highlight.json": parcels_highlight_recipe(),
               **{recipe: thresholds_recipe(copies) for recipe, _, copies in FIG4}}
    (HERE / "recipes").mkdir(exist_ok=True)
    for name, recipe in recipes.items():
        (HERE / "recipes" / name).write_text(json.dumps(recipe, indent=2) + "\n")

    with tempfile.TemporaryDirectory(prefix="comicbrain_paper_") as tmp:
        work = Path(args.work) if args.work else Path(tmp)
        (work / "recipes").mkdir(parents=True, exist_ok=True)
        for name in recipes:
            shutil.copy2(HERE / "recipes" / name, work / "recipes" / name)
        prepare_inputs(work / "data")
        out = Path(args.out)
        if args.only in (None, "1"):
            for key, _, cmap, hi in MAPS:
                if not (work / f"fig1_{key}.png").exists():
                    run(fig1_command(key, cmap, hi), work)
            export(figure1_html(work), out, "paper_figure1", args.scale)
        if args.only in (None, "2"):
            if not (work / "composition.png").exists():
                run(FIG2A_COMMAND, work)
            for voxels, _ in FIG2B:
                if not (work / f"language_{voxels}.png").exists():
                    run(fig2b_command(voxels), work)
            export(figure2_html(work), out, "paper_figure2", args.scale)
        if args.only in (None, "3"):
            write_field_table(args.field, work)
            for recipe, image in FIELD_IMAGES:
                if not (work / image).exists():
                    run(fig3_command(recipe, image), work)
            export(figure3_html(work), out, "paper_figure3", args.scale)
        if args.only in (None, "4"):
            for recipe, image, copies in FIG4:
                if not (work / image).exists():
                    run(fig4_command(recipe, image, copies), work)
            export(figure4_html(work), out, "paper_figure4", args.scale)


if __name__ == "__main__":
    main()
