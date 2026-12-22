"""The same parcel table or surface map renders to the same PNG bytes from cb.render and from
`comicbrain render`. test_render_inputs.py makes the same comparison without a browser."""
import subprocess
import sys

import nibabel as nib
import numpy as np
import pytest

import comicbrain as cb
from comicbrain.parcels import region_names, write_value_table

SIZE = ["--grid", "1x2", "--views", "left_lateral,right_medial", "--width", "500", "--height", "300", "--scale", "1"]
KW = dict(grid="1x2", views=["left_lateral", "right_medial"], width=500, height=300, scale=1)


@pytest.fixture(scope="module")
def session():
    with cb.RenderSession() as s:
        yield s


def cli_pngs(tmp_path, *args):
    """The brain and colour-bar PNG bytes of one `comicbrain render` command."""
    out = tmp_path / "cli.png"
    r = subprocess.run([sys.executable, "-m", "comicbrain", "render", *map(str, args), *SIZE, "-o", str(out)],
                       capture_output=True, text=True)
    assert r.returncode == 0, r.stderr[-2000:]
    return out.read_bytes(), (tmp_path / "cli_colorbars.png").read_bytes()


@pytest.mark.slow
def test_dk68_parcel_table_matches_the_cli(tmp_path, session):
    table = {name: float(v) for name, v in zip(region_names("dk68"), np.sin(np.arange(68) / 5))}
    csv = write_value_table(table, tmp_path / "values.csv")
    fig = cb.render(parcel_values=csv, parcel_atlas="dk68", session=session, **KW)
    assert (fig.png, fig.colorbar_png) == cli_pngs(tmp_path, "--parcel-values", csv, "--parcel-atlas", "dk68")
    in_memory = cb.render(parcel_values=table, parcel_atlas="dk68", session=session, **KW)
    assert in_memory.png == fig.png
    # The defaults are visible: without the borders the picture differs.
    plain = cb.render(parcel_values=table, parcel_atlas="dk68", session=session,
                      style={"parcellation": {"enabled": False}}, **KW)
    assert plain.png != fig.png


@pytest.mark.slow
def test_fsaverage_surface_map_matches_the_cli(tmp_path, session):
    maps = {}
    for hemi, sign in (("lh", 1), ("rh", -1)):
        values = (3 * sign * np.sin(np.arange(10242) / 900)).astype(np.float32)       # fsaverage5
        maps[hemi] = tmp_path / f"{hemi}.effect.func.gii"
        nib.save(nib.gifti.GiftiImage(darrays=[nib.gifti.GiftiDataArray(values)]), maps[hemi])
    fig = cb.render(surface_maps=[{**maps, "name": "Effect"}], threshold=1, cmap="RdBu_r", session=session, **KW)
    assert (fig.png, fig.colorbar_png) == cli_pngs(
        tmp_path, "--surface-map", f"lh={maps['lh']},rh={maps['rh']},name=Effect", "--threshold", "1", "--cmap", "RdBu_r")
