"""Cortex + subcortex parcel tables in headless Chromium: the shipped JS colours each subcortical
structure with its value's colour on the shared scale, and the CLI renders the 1,014-region example.
Kept apart from test_subcortex_values.py because these launch a browser (the optional CI job)."""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

from comicbrain import parcels as P

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "comicbrain" / "web" / "data"
EXAMPLE = ROOT / "examples" / "parcels_1014"
ATLAS = "schaefer1000_7"


def _example():
    values = np.loadtxt(EXAMPLE / "simulated_values.txt")                 # (1014,)
    names = (EXAMPLE / "model_order_names.txt").read_text().split()          # (1014,)
    return values, names


# --- colours: the shipped JS modules, evaluated in headless Chromium -----------------------------

def _linear_colour(v, vmax, lo=None, cmap="managua"):
    """Expected linear-light colour: `cmap` sampled at t (linear LUT interpolation, gamma 1).
    Symmetric limits (and the positive half): t = 0.5 + 0.5 v / vmax. Explicit [lo, vmax]: linear."""
    lut = np.asarray(json.loads((DATA / "colormaps.json").read_text())["maps"][cmap]["lut"])
    t = (v - lo) / (vmax - lo) if lo is not None else 0.5 + 0.5 * v / vmax
    x = np.clip(t, 0, 1) * (len(lut) - 1)
    i = min(len(lut) - 2, int(np.floor(x)))
    c = lut[i] + (lut[i + 1] - lut[i]) * (x - i)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def _evaluate_colours(cases):
    from comicbrain.render import RenderSession, _serve_dir
    httpd, port = _serve_dir(ROOT / "comicbrain" / "web")
    try:
        with RenderSession() as s:
            page = s.browser.new_page()
            try:
                page.goto(f"http://localhost:{port}/data/scene.json", wait_until="domcontentloaded")
                return page.evaluate("""async (cases) => {
                    const {normalizeConfig} = await import('/core/config-schema.js');
                    const {loadColormaps} = await import('/core/colormap.js');
                    const {subcortexColors} = await import('/core/subcortex-colors.js');
                    const {colorbarModel} = await import('/controls/colorbar.js');
                    const cm = loadColormaps(await (await fetch('/data/colormaps.json')).json());
                    return cases.map(({style, meta}) => {
                        const config = normalizeConfig({layout: {panels: [{id: 'a', cell: {row: 0, col: 0},
                            camera: {plane: 'dorsal'}}]}, style});
                        const {colors} = subcortexColors(config, [meta], cm);
                        const bar = colorbarModel(config, meta, cm, 0);
                        return {colors: Object.fromEntries(colors), min: bar.min, max: bar.max,
                                bar: Object.fromEntries(Object.entries(meta.subcortexValues)
                                    .map(([k, v]) => [k, bar.colorAt(v)]))};
                    });
                }""", cases)
            finally:
                page.close()
    finally:
        httpd.shutdown()
        httpd.server_close()


@pytest.mark.slow
def test_subcortex_colours_are_the_colormap_colours_under_the_shared_limits():
    style = {"colormap": "managua", "gamma": 1, "threshold": 1e-9}
    sub = {"L-Thalamus": 1.3, "R-Caudate": -0.25, "L-Pallidum": 0.0, "R-Accumbens": 3.94}
    signed = {"subcortexValues": sub, "maxAbsValue": 3.94, "diverging": True, "negativeOnly": False, "threshold": 1e-9}
    positive = {**signed, "subcortexValues": {k: abs(v) for k, v in sub.items()}, "diverging": False}
    clim = {**style, "clim": [-1.0, 2.0]}
    out = _evaluate_colours([{"style": style, "meta": signed}, {"style": style, "meta": positive},
                             {"style": clim, "meta": signed}])

    def check(res, values, vmax, lo=None):
        assert "L-Pallidum" not in res["colors"]          # exactly 0: below the epsilon threshold
        for k, v in values.items():
            if v == 0:
                continue
            want = _linear_colour(v, vmax, lo)
            assert np.allclose(res["colors"][k], want, atol=1e-6), k
            # ... and the colour bar shows that same colour at that value (sRGB 0-255).
            srgb = np.where(want <= 0.0031308, want * 12.92, 1.055 * want ** (1 / 2.4) - 0.055)
            assert np.abs(np.asarray(res["bar"][k]) - np.round(srgb * 255)).max() <= 1, k

    # Signed: symmetric limits, zero at Managua's neutral midpoint.
    check(out[0], sub, 3.94)
    assert (out[0]["min"], out[0]["max"]) == (-3.94, 3.94)
    # All positive: the positive half of Managua, so 1.3 has the same colour as in the signed map.
    check(out[1], positive["subcortexValues"], 3.94)
    assert (out[1]["min"], out[1]["max"]) == (0, 3.94)
    assert np.allclose(out[1]["colors"]["L-Thalamus"], out[0]["colors"]["L-Thalamus"])
    # Explicit vmin/vmax override: linear across the whole map, like the cortex.
    check(out[2], sub, 2.0, lo=-1.0)


@pytest.mark.slow
def test_cli_renders_the_1014_example_with_subcortex_in_its_scale_colour(tmp_path):
    csv = P.write_value_table(P.model_vector_to_table(*_example(), ATLAS), tmp_path / "simulated.csv")
    out = tmp_path / "simulated.png"
    recipe = EXAMPLE / "cortex_subcortex.json"
    r = subprocess.run([sys.executable, "-m", "comicbrain.core", "render", "--parcel-values", str(csv),
                        "--parcel-atlas", ATLAS, "--spec", str(recipe),
                        "-o", str(out), "--width", "900", "--height", "500", "--scale", "1"],
                       capture_output=True, text=True, cwd=ROOT)
    assert r.returncode == 0, r.stderr
    assert (tmp_path / "simulated_colorbars.png").exists()
    from PIL import Image
    im = np.asarray(Image.open(out).convert("RGB")).astype(int)            # (500, 900, 3)
    values, _ = _example()
    cmap = json.loads(recipe.read_text())["style"]["colormap"]
    want = _linear_colour(values[0], np.abs(values).max(), cmap=cmap)       # L-Thalamus
    srgb = np.round(np.where(want <= 0.0031308, want * 12.92, 1.055 * want ** (1 / 2.4) - 0.055) * 255)
    # The left structures stand in front of the right medial wall (bottom-right cell), so that
    # panel holds a patch of exactly the thalamus colour.
    cell = im[250:, 450:]
    assert (np.abs(cell - srgb).max(axis=2) <= 1).sum() > 200


@pytest.mark.slow
def test_cerebellum_outline_is_one_closed_stroke(tmp_path):
    """The left cerebellum alone (opaque, white on white), from the side and from the midline. Its
    outline must be one closed stroke: one dark component around one white interior. The hollow,
    stair-stepped mesh and the depth-step outline gave short feathered dashes inside it."""
    from PIL import Image
    from scipy import ndimage
    import comicbrain
    content = {"roles": ["anatomy"], "hemisphere": "lh", "anatomyHemisphere": "lh",
               "anatomyCategories": ["cereb_l"], "anatomyStyle": "opaque"}
    spec = {"version": "2.0",
            "layout": {"mode": "grid", "grid": {"rows": 1, "cols": 2, "rowWeights": [1], "colWeights": [1, 1]},
                       "panels": [{"id": p, "cell": {"row": 0, "col": i}, "camera": {"plane": p},
                                   "content": content} for i, p in enumerate(["left_lateral", "left_medial"])]},
            "style": {"outline": {"width": 6}},
            "render": {"width": 900, "height": 450, "pixelRatio": 1, "background": "#ffffff", "colorbar": False}}
    out = tmp_path / "cerebellum.png"
    comicbrain.render_spec(spec, str(ROOT / "comicbrain" / "web" / "test_sphere.nii.gz")).save(out)
    im = np.asarray(Image.open(out).convert("L"))
    for name, panel in (("lateral", im[:, :450]), ("medial", im[:, 450:])):
        dark = panel < 128
        assert ndimage.label(dark)[1] == 1, f"{name}: stray strokes beside the outline"
        assert ndimage.label(~dark)[1] == 2, f"{name}: the outline is not one closed loop"


@pytest.mark.slow
def test_ventral_dc_and_cerebellum_rows_colour_their_meshes(tmp_path):
    """The left subcortex and cerebellum from the midline, opaque. The ventral diencephalon mesh
    (scene.json `show: valued`) is drawn only when a table names it, so figures without such a row
    are unchanged, and a value colours it. A cerebellar cortex row colours the cerebellum, which
    must not show through the brainstem in front of it: an uncoloured opaque structure used to
    occlude only from its back faces, so a coloured neighbour reaching into it showed through."""
    from PIL import Image
    from comicbrain.figure import render_spec
    from comicbrain.render import RenderSession
    content = {"roles": ["anatomy"], "hemisphere": "lh", "anatomyHemisphere": "lh",
               "anatomyCategories": ["subcort_l", "cereb_l", "brainstem"], "anatomyStyle": "opaque"}
    spec = {"version": "2.0",
            "layout": {"mode": "grid", "grid": {"rows": 1, "cols": 1, "rowWeights": [1], "colWeights": [1]},
                       "panels": [{"id": "a", "cell": {"row": 0, "col": 0}, "camera": {"plane": "left_medial"},
                                   "content": content}]},
            "style": {"colormap": "managua", "gamma": 1, "threshold": 1e-9, "clim": [-1, 1]},
            "render": {"width": 600, "height": 450, "pixelRatio": 1, "background": "#ffffff", "colorbar": False}}

    def render(sess, name, rows):
        csv = tmp_path / f"{name}.csv"
        csv.write_text("region,value\n7Networks_LH_Vis_1,0.5\n" + "".join(f"{k},{v}\n" for k, v in rows.items()))
        out = tmp_path / f"{name}.png"
        render_spec(spec, [{"type": "parcel", "path": str(csv), "atlas": ATLAS}], out=out, session=sess)
        return np.asarray(Image.open(out).convert("RGB")).astype(int)

    def patch(im, v):
        """Pixels within 1 level of the sRGB colour value v takes under clim [-1, 1]."""
        want = _linear_colour(v, 1.0, lo=-1.0)
        srgb = np.round(np.where(want <= 0.0031308, want * 12.92, 1.055 * want ** (1 / 2.4) - 0.055) * 255)
        return np.abs(im - srgb).max(axis=2) <= 1

    with RenderSession() as sess:
        plain = render(sess, "plain", {})
        named = render(sess, "named", {"Left-VentralDC": 0.0})       # named, below the threshold
        vdc = render(sess, "vdc", {"Left-VentralDC": -0.9})
        brainstem = render(sess, "brainstem", {"Brain-Stem": 0.4})
        cereb = render(sess, "cereb", {"Left-Cerebellum-Cortex": 0.9})
    assert (np.abs(plain - named).max(axis=2) > 0).sum() > 100     # naming it adds its contour
    assert patch(vdc, -0.9).sum() > 300 and not patch(plain, -0.9).any()
    stem = patch(brainstem, 0.4)
    assert stem.sum() > 2000 and patch(cereb, 0.9).sum() > 2000
    assert (patch(cereb, 0.9) & stem).sum() < 20
